import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Settings, Copy, RefreshCw, Trash2, Plus, Check, X } from 'lucide-react';
import '../../styles/BusinessIntegrations.css';

const INTEGRATIONS = [
  {
    id: 'webhooks',
    nameKey: 'webhooks',
    description: 'Receive real-time notifications for events',
    icon: '🔗',
    status_field: 'webhooks_enabled'
  },
  {
    id: 'sms',
    nameKey: 'sms',
    description: 'Send appointment reminders via SMS',
    icon: '📱',
    status_field: 'sms_enabled'
  },
  {
    id: 'calendar',
    nameKey: 'calendar',
    description: 'Request Google Calendar connection',
    icon: '📅',
    status_field: 'calendar_sync_enabled'
  }
];

const WEBHOOK_EVENTS = [
  { id: 'appointment.created', nameKey: 'appointmentCreated', descriptionKey: 'appointmentCreatedDesc' },
  { id: 'appointment.confirmed', nameKey: 'appointmentConfirmed', descriptionKey: 'appointmentConfirmedDesc' },
  { id: 'appointment.completed', nameKey: 'appointmentCompleted', descriptionKey: 'appointmentCompletedDesc' },
  { id: 'appointment.cancelled', nameKey: 'appointmentCancelled', descriptionKey: 'appointmentCancelledDesc' },
  { id: 'payment.received', nameKey: 'paymentReceived', descriptionKey: 'paymentReceivedDesc' },
  { id: 'customer.joined', nameKey: 'newCustomer', descriptionKey: 'newCustomerDesc' },
  { id: 'review.received', nameKey: 'reviewReceived', descriptionKey: 'reviewReceivedDesc' }
];

// Group 19 slice 3: delivery status / error-category / health label keys.
const STATUS_LABELS = { pending: 'statusPending', delivered: 'statusDelivered', failed: 'statusFailed' };
const CATEGORY_LABELS = {
  auth: 'categoryAuth',
  provider: 'categoryProvider',
  payload: 'categoryPayload',
  timeout: 'categoryTimeout',
  config: 'categoryConfig',
};
const HEALTH_LABELS = {
  healthy: 'healthHealthy',
  degraded: 'healthDegraded',
  failing: 'healthFailing',
  pending: 'healthPending',
  never_delivered: 'healthNeverDelivered',
};

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const records = value => Array.isArray(value) && value.every(record);
const count = value => (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 0;
const integrationShape = data => record(data) &&
  ['stripe_connected','webhooks_enabled','sms_enabled','calendar_sync_enabled'].every(key => typeof data[key] === 'boolean') &&
  (typeof data.stripe_ready_for_checkout === 'boolean' || (data.stripe_connected === false && data.stripe_ready_for_checkout == null)) &&
  (data.integrations_health == null || records(data.integrations_health));
const webhookShape = data => records(data) && data.every(row => Array.isArray(row.events));
const comparisonShape = data => record(data) && record(data.from) && record(data.to) && record(data.diff) &&
  ['added','removed','changed'].every(key => records(data.diff[key]));

export function BusinessIntegrations({ businessId }) {
  return <ScopedBusinessIntegrations key={businessId} businessId={businessId} />;
}

function ScopedBusinessIntegrations({ businessId }) {
  const { t } = useTranslation();
  const [integrations, setIntegrations] = useState({});
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(false);
  const [webhookReadError,setWebhookReadError]=useState(false);
  const [webhooksLoading,setWebhooksLoading]=useState(true);
  const [membersReadError,setMembersReadError]=useState(false);
  const [mutationBusy,setMutationBusy]=useState(false);
  const mutation=useRef(false);
  const runMutation=async operation=>{
    if(mutation.current||!mounted.current)return;
    mutation.current=true;setMutationBusy(true);
    try{await operation();}finally{mutation.current=false;if(mounted.current)setMutationBusy(false);}
  };
  const [webhooks, setWebhooks] = useState([]);
  const [showWebhookForm, setShowWebhookForm] = useState(false);
  const [webhookForm, setWebhookForm] = useState({
    url: '',
    events: []
  });
  const [savingIntegration, setSavingIntegration] = useState(null);
  const [newApiKey, setNewApiKey] = useState('');
  // G19R2-B2: one Idempotency-Key per regeneration intent. It is kept
  // across a failed attempt (a lost response may still have rotated
  // server-side, and the retry then replays instead of rotating a
  // second time and killing a grace window early) and cleared on
  // success, so the next intentional regeneration is a fresh intent.
  const apiKeyRegenIdempotencyRef = useRef(null);
  const [newWebhookSecret, setNewWebhookSecret] = useState('');
  const [testingWebhookId, setTestingWebhookId] = useState(null);
  const [rotatingWebhookId, setRotatingWebhookId] = useState(null);
  // Group 19 slice 3: owner delivery history (971), failed view (972),
  // receipt (975), owner replay (973).
  const [showHistory, setShowHistory] = useState(false);
  const [deliveries, setDeliveries] = useState([]);
  const [deliveryTotal, setDeliveryTotal] = useState(0);
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [deliveryFilters, setDeliveryFilters] = useState({ status: '', category: '', webhookId: '', failedOnly: false });
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryError, setDeliveryError] = useState(false);
  const [requestedDeliveryPage, setRequestedDeliveryPage] = useState(1);
  const [selectedDelivery, setSelectedDelivery] = useState(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const [receiptId, setReceiptId] = useState(null);
  const [receiptError, setReceiptError] = useState(false);
  const [replayingDeliveryId, setReplayingDeliveryId] = useState(null);
  const visibleDelivery = useRef(null);
  visibleDelivery.current = { receiptId, showHistory, deliveryPage, deliveryFilters };
  // Group 19 slice 5: environments (965/966/970), promotion (969),
  // config versions and compare (968), production owner (967).
  const [members, setMembers] = useState([]);
  const [webhookFormEnvironment, setWebhookFormEnvironment] = useState('production');
  const [versionsType, setVersionsType] = useState('');
  const [versionsEnvironment, setVersionsEnvironment] = useState('production');
  const [versions, setVersions] = useState([]);
  const [versionsTotal, setVersionsTotal] = useState(0);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState(false);
  const [compareFrom, setCompareFrom] = useState('');
  const [compareTo, setCompareTo] = useState('');
  const [compareResult, setCompareResult] = useState(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const [checklistLoading, setChecklistLoading] = useState(false);
  const [checklistError, setChecklistError] = useState(null);
  const [promotingType, setPromotingType] = useState(null);
  const [creatingTestType, setCreatingTestType] = useState(null);
  const [ownerUserId, setOwnerUserId] = useState('');
  const [settingOwnerType, setSettingOwnerType] = useState(null);

  // Generations fence overlapping reads inside the same mounted business.
  // Parent also keys this owner room by workspace/auth scope.
  const mounted = useRef(false);
  const generations = useRef({});
  const invalidateRead = name => { generations.current[name] = (generations.current[name] || 0) + 1; };
  const startRead = name => {
    invalidateRead(name);
    const generation = generations.current[name];
    return () => mounted.current && generations.current[name] === generation;
  };
  useEffect(() => {
    mounted.current = true;
    loadIntegrations();
    return () => {
      mounted.current = false;
      for (const name of Object.keys(generations.current)) invalidateRead(name);
    };
  }, [businessId]);

  const loadIntegrations = async () => {
    if(!mounted.current)return;
    const current=startRead('integrations');
    setLoading(true);setReadError(false);setWebhookReadError(false);setWebhooksLoading(true);setMembersReadError(false);
    const path='/businesses/'+businessId;
    const core=api.get(path+'/integrations')
      .then(res=>{if(!integrationShape(res.data))throw Error('Invalid integration response');if(current())setIntegrations(res.data);})
      .catch(()=>{if(current()){setReadError(true);setIntegrations({});
        for(const name of ['deliveries','receipt','versions','compare','checklist'])invalidateRead(name);
        setShowHistory(false);setDeliveries([]);setSelectedDelivery(null);setReceiptId(null);setVersionsType('');setVersions([]);setCompareResult(null);setChecklist(null);}})
      .finally(()=>{if(current())setLoading(false);});
    const hooks=api.get(path+'/webhooks')
      .then(res=>{if(!webhookShape(res.data))throw Error('Invalid webhook response');if(current())setWebhooks(res.data);})
      .catch(()=>{if(current()){setWebhookReadError(true);setWebhooks([]);}}).finally(()=>{if(current())setWebhooksLoading(false);});
    void api.get(path+'/memberships')
      .then(res=>{if(!records(res.data?.data))throw Error('Invalid member response');if(current())setMembers(res.data.data);})
      .catch(()=>{if(current()){setMembersReadError(true);setMembers([]);}});
    await Promise.allSettled([core,hooks]);
  };

  const handleAddWebhook = async () => {
    if (!webhookForm.url || webhookForm.events.length === 0) {
      if(mounted.current)toast.error(t('businessHub.integrations.toastWebhookFieldsRequired'));
      return;
    }

    try {
      const response = await api.post(
        `/businesses/${businessId}/webhooks`,
        { ...webhookForm, environment: webhookFormEnvironment }
      );
      // The webhook secret is shown once, like the API key: the server
      // never returns it again, so keep it in state until dismissed.
      if(!mounted.current)return;
      if(!response.data?.webhook_secret||!response.data?.id)throw Error('Unconfirmed webhook creation');
      setNewWebhookSecret(response.data.webhook_secret);
      toast.success(t('businessHub.integrations.toastWebhookCreated'));
      setShowWebhookForm(false);
      setWebhookForm({ url: '', events: [] });
      loadIntegrations();
    } catch (error) {
      if (error.response?.data?.code === 'webhook_duplicate') {
        if(mounted.current)toast.error(t('businessHub.integrations.webhookDuplicate'));
      } else {
        if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.toastWebhookCreateFail'));
      }
    }
  };

  const handleRotateWebhookSecret = async (webhookId) => {
    const version=webhooks.find(w=>w.id===webhookId)?.rotation_version;
    if(!version||webhookReadError||webhooksLoading)return;
    if (!window.confirm(t('businessHub.integrations.confirmRotateWebhookSecret'))) return;

    try {
      setRotatingWebhookId(webhookId);
      const response = await api.post(
        `/businesses/${businessId}/webhooks/${webhookId}/rotate`,{expectedVersion:version}
      );
      if(!mounted.current)return;
      if(response.data?.success!==true||!response.data?.webhook_secret)throw Error('Unconfirmed webhook rotation');
      setNewWebhookSecret(response.data.webhook_secret);
      toast.success(t('businessHub.integrations.webhookSecretRotated'));
      loadIntegrations();
    } catch (error) {
      if(mounted.current){toast.error(error.response?.data?.error || t('businessHub.integrations.rotationUncertain'));await loadIntegrations();}
    } finally {
      setRotatingWebhookId(null);
    }
  };

  const handleDeleteWebhook = async (webhookId) => {
    if (!window.confirm(t('businessHub.integrations.confirmDeleteWebhook'))) return;

    try {
      await api.delete(
        `/businesses/${businessId}/webhooks/${webhookId}`
      );
      if(mounted.current)toast.success(t('businessHub.integrations.toastWebhookDeleted'));
      loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(t('businessHub.integrations.toastWebhookDeleteFail'));
    }
  };

  const handleTestWebhook = async (webhookId) => {
    try {
      setTestingWebhookId(webhookId);
      await api.post(
        `/businesses/${businessId}/webhooks/${webhookId}/test`
      );
      if(mounted.current)toast.success(t('businessHub.integrations.testWebhookSent'));
      loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(t('businessHub.integrations.testWebhookFailed'));
    } finally {
      setTestingWebhookId(null);
    }
  };

  const closeReceipt = () => {
    visibleDelivery.current = { ...visibleDelivery.current, receiptId:null };
    invalidateRead('receipt'); setReceiptId(null); setSelectedDelivery(null);
    setReceiptError(false); setLoadingReceipt(false);
  };
  const loadDeliveries = async (page = 1, filters = deliveryFilters) => {
    const current = startRead('deliveries');
    setDeliveryLoading(true); setDeliveryError(false); setRequestedDeliveryPage(page);
    setDeliveries([]); setDeliveryTotal(0);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (filters.failedOnly) params.set('status', 'failed');
      else if (filters.status) params.set('status', filters.status);
      if (filters.category) params.set('category', filters.category);
      if (filters.webhookId) params.set('webhook_id', filters.webhookId);
      const res = await api.get(`/businesses/${businessId}/webhooks/deliveries?${params.toString()}`);
      if (!current()) return;
      if (!records(res.data?.deliveries) || !count(res.data.total) || !count(res.data.page) || Number(res.data.page)<1) throw new Error('Invalid delivery list');
      setDeliveries(res.data.deliveries);
      setDeliveryTotal(Number(res.data.total));
      setDeliveryPage(Number(res.data.page));
    } catch { if (current()) setDeliveryError(true); }
    finally { if (current()) setDeliveryLoading(false); }
  };

  const toggleHistory = () => {
    const next = !showHistory;
    visibleDelivery.current = { ...visibleDelivery.current, showHistory:next };
    setShowHistory(next);
    if (next) loadDeliveries(1, deliveryFilters);
    else { invalidateRead('deliveries'); closeReceipt(); }
  };

  const applyDeliveryFilter = (patch) => {
    const nextFilters = { ...deliveryFilters, ...patch };
    visibleDelivery.current = { ...visibleDelivery.current, deliveryFilters:nextFilters, deliveryPage:1 };
    setDeliveryFilters(nextFilters);
    closeReceipt();
    loadDeliveries(1, nextFilters);
  };

  const openDeliveryReceipt = async (deliveryId) => {
    const current = startRead('receipt');
    visibleDelivery.current = { ...visibleDelivery.current, receiptId:deliveryId };
    setReceiptId(deliveryId); setSelectedDelivery(null); setReceiptError(false); setLoadingReceipt(true);
    try {
      const res = await api.get(`/businesses/${businessId}/webhooks/deliveries/${deliveryId}`);
      if (!current()) return;
      if (!record(res.data?.delivery) || String(res.data.delivery.id) !== String(deliveryId)) throw new Error('Invalid delivery receipt');
      setSelectedDelivery(res.data.delivery);
    } catch { if (current()) setReceiptError(true); }
    finally { if (current()) setLoadingReceipt(false); }
  };

  const handleReplayDelivery = async (deliveryId) => {
    try {
      setReplayingDeliveryId(deliveryId);
      await api.post(`/businesses/${businessId}/webhooks/deliveries/${deliveryId}/replay`);
      if (!mounted.current) return;
      if(mounted.current)toast.success(t('businessHub.integrations.deliveryReplayed'));
      // Re-read the receipt so it shows the fresh attempt, signature
      // headers, and status instead of the replay response, which
      // carries no headers.
      if (visibleDelivery.current.showHistory && String(visibleDelivery.current.receiptId) === String(deliveryId)) {
        await openDeliveryReceipt(deliveryId);
      }
      if (mounted.current && visibleDelivery.current.showHistory) {
        loadDeliveries(visibleDelivery.current.deliveryPage, visibleDelivery.current.deliveryFilters);
      }
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.deliveryReplayFailed'));
    } finally {
      setReplayingDeliveryId(null);
    }
  };

  // Last sync / last error for one business_integrations row (963).
  const syncLineFor = (type) => {
    const row = (integrations.integrations_health || []).find((item) => item.integration_type === type && item.environment === 'production');
    if (!row) return null;
    const synced = row.last_sync_at
      ? new Date(row.last_sync_at).toLocaleDateString()
      : t('businessHub.integrations.syncNever');
    return row.last_error
      ? `${t('businessHub.integrations.lastSync')}: ${synced} - ${t('businessHub.integrations.lastError')}: ${row.last_error}`
      : `${t('businessHub.integrations.lastSync')}: ${synced}`;
  };

  const handleToggleSms = async () => {
    const nextEnabled = !integrations.sms_enabled;

    try {
      setSavingIntegration('sms');
      await api.patch(
        `/businesses/${businessId}/integrations/sms_notifications`,
        { enabled: nextEnabled }
      );
      if(mounted.current)toast.success(nextEnabled ? t('businessHub.integrations.smsEnabled') : t('businessHub.integrations.smsDisabled'));
      await loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.smsUpdateFailed'));
    } finally {
      setSavingIntegration(null);
    }
  };

  const handleRequestCalendarSetup = async () => {
    try {
      setSavingIntegration('calendar');
      await api.patch(
        `/businesses/${businessId}/integrations/google_calendar`,
        { enabled: true, setup_requested: true }
      );
      if(mounted.current)toast.success(t('businessHub.integrations.calendarSetupSaved'));
      await loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.calendarSetupFailed'));
    } finally {
      setSavingIntegration(null);
    }
  };

  const handleRegenerateApiKey = async () => {
    if (!window.confirm(t('businessHub.integrations.regenerateConfirm'))) return;

    try {
      setSavingIntegration('api-key');
      if (!apiKeyRegenIdempotencyRef.current) {
        apiKeyRegenIdempotencyRef.current = (window.crypto && window.crypto.randomUUID)
          ? window.crypto.randomUUID()
          : `api-key-regen-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      }
      const response = await api.post(
        `/businesses/${businessId}/integrations/api-key/regenerate`,
        {},
        { headers: { 'Idempotency-Key': apiKeyRegenIdempotencyRef.current } }
      );
      apiKeyRegenIdempotencyRef.current = null;
      const apiKey = response.data?.api_key || '';
      setNewApiKey(apiKey);
      // The full key is shown once (newApiKey). The persistent record only
      // ever carries the masked form, so refresh it from a re-fetch instead
      // of storing the secret in component state. The re-fetch also
      // carries the previous key's masked form and grace deadline
      // (G19-A15), so the owner sees the overlap window.
      setIntegrations((current) => ({ ...current, api_key: undefined, api_key_masked: undefined }));
      if (response.data?.idempotent_replay) {
        // The first attempt already rotated; its key was shown only
        // once and cannot be shown again.
        if(mounted.current)toast.success(t('businessHub.integrations.apiKeyRegenerateReplayed'));
      } else {
        if(mounted.current)toast.success(t('businessHub.integrations.apiKeyRegenerated'));
      }
      loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.apiKeyRegenerateFailed'));
    } finally {
      setSavingIntegration(null);
    }
  };

  const toggleWebhookEvent = (eventId) => {
    setWebhookForm({
      ...webhookForm,
      events: webhookForm.events.includes(eventId)
        ? webhookForm.events.filter(e => e !== eventId)
        : [...webhookForm.events, eventId]
    });
  };

  const copyToClipboard = async (text) => {
    try { await navigator.clipboard.writeText(text); toast.success(t('common.copied')); }
    catch { toast.error(t('common.failed')); }
  };

  const handleFinishStripeSetup = async () => {
    try {
      setSavingIntegration('stripe');
      const response = await api.post(`/businesses/${businessId}/integrations/stripe/continue-setup`);
      if (!mounted.current) return;
      if (response.data?.already_ready) {
        if(mounted.current)toast.success(t('businessHub.integrations.stripeReady'));
        await loadIntegrations();
        return;
      }
      const url = response.data?.url;
      if (!url) {
        throw new Error('missing_setup_url');
      }
      window.location.href = url;
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.toastStripeStartFail'));
    } finally {
      setSavingIntegration(null);
    }
  };

  const handleConnectStripe = async () => {
    try {
      setSavingIntegration('stripe');
      const response = await api.post(`/businesses/${businessId}/integrations/stripe/auth`);
      if (!mounted.current) return;
      const url = response.data?.auth_url;
      if (!url) {
        throw new Error('missing_auth_url');
      }
      window.location.href = url;
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.toastStripeStartFail'));
    } finally {
      setSavingIntegration(null);
    }
  };

  const handleDisconnectStripe = async () => {
    if (!window.confirm(t('businessHub.integrations.confirmDisconnectStripe'))) return;
    try {
      setSavingIntegration('stripe');
      await api.post(`/businesses/${businessId}/integrations/stripe/disconnect`);
      if(mounted.current)toast.success(t('businessHub.integrations.toastStripeDisconnected'));
      await loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.toastStripeDisconnectFail'));
    } finally {
      setSavingIntegration(null);
    }
  };

  // Group 19 slice 5: test workspace, versions, compare, checklist,
  // promote, production owner.
  const healthRows = integrations.integrations_health || [];
  const testRowFor = (type) => healthRows.find((row) => row.integration_type === type && row.environment === 'test');
  const ownerOptions = [];
  if (integrations.business_owner_id) {
    ownerOptions.push({
      id: integrations.business_owner_id,
      role: 'owner',
      label: t('businessHub.integrations.productionOwnerBusinessOwner'),
    });
  }
  for (const member of members) {
    if (member.status === 'active' && member.member_id) {
      const name = `${member.first_name || ''} ${member.last_name || ''}`.trim();
      ownerOptions.push({
        id: member.member_id,
        role: member.role,
        label: name || member.user_email || member.invite_email || member.member_id,
      });
    }
  }

  const handleCreateTestWorkspace = async (type) => {
    try {
      setCreatingTestType(type);
      await api.patch(`/businesses/${businessId}/integrations/${type}`, { enabled: true, environment: 'test', config: {} });
      if(mounted.current)toast.success(t('businessHub.integrations.testWorkspaceCreated'));
      await loadIntegrations();
    } catch (error) {
      if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.testWorkspaceCreateFailed'));
    } finally {
      setCreatingTestType(null);
    }
  };

  const handleLoadVersions = async (type, environment) => {
    const current = startRead('versions');
    invalidateRead('compare');
    setVersionsLoading(true); setVersionsError(false); setVersions([]); setVersionsTotal(0);
    setVersionsType(type); setVersionsEnvironment(environment);
    setCompareResult(null); setCompareError(null); setComparing(false); setCompareFrom(''); setCompareTo('');
    try {
      const res = await api.get(`/businesses/${businessId}/integrations/${type}/config/versions`, { params: { environment, limit: 20 } });
      if (!current()) return;
      if (!records(res.data?.versions) || !count(res.data.total)) throw new Error('Invalid version list');
      setVersions(res.data.versions); setVersionsTotal(Number(res.data.total));
    } catch { if (current()) setVersionsError(true); }
    finally { if (current()) setVersionsLoading(false); }
  };

  const readComparison = async (type, params) => {
    const current = startRead('compare');
    setComparing(true); setCompareResult(null); setCompareError(null);
    try {
      const res = await api.get(`/businesses/${businessId}/integrations/${type}/config/compare`, { params });
      if (!current()) return;
      if (!comparisonShape(res.data)) throw new Error('Invalid comparison');
      setCompareResult(res.data);
    } catch { if (current()) setCompareError({ type, params }); }
    finally { if (current()) setComparing(false); }
  };
  const handleCompareVersions = async () => {
    if (!compareFrom || !compareTo) return;
    await readComparison(versionsType, { environment: versionsEnvironment, from: compareFrom, to: compareTo });
  };
  const handleCompareEnvironments = type => readComparison(type, { mode: 'test-vs-production' });

  const handleLoadChecklist = async (type) => {
    const current = startRead('checklist');
    setChecklistLoading(true); setChecklist(null); setChecklistError(null);
    try {
      const res = await api.get(`/businesses/${businessId}/integrations/${type}/promote/checklist`);
      if (!current()) return;
      if (!records(res.data?.checks) || typeof res.data.promotable !== 'boolean') throw new Error('Invalid checklist');
      setChecklist({ type, ...res.data });
    } catch { if (current()) setChecklistError(type); }
    finally { if (current()) setChecklistLoading(false); }
  };

  const handlePromote = async (type) => {
    if (!window.confirm(t('businessHub.integrations.confirmPromote'))) return;
    try {
      setPromotingType(type);
      await api.post(`/businesses/${businessId}/integrations/${type}/promote`);
      if(mounted.current)toast.success(t('businessHub.integrations.promoted'));
      invalidateRead('checklist'); setChecklistLoading(false); setChecklistError(null); setChecklist(null);
      await loadIntegrations();
    } catch (error) {
      if (error.response?.data?.code === 'promotion_checklist_failed') {
        invalidateRead('checklist'); setChecklistLoading(false); setChecklistError(null);
        setChecklist({ type, checks: error.response.data.checks || [], promotable: false });
        if(mounted.current)toast.error(t('businessHub.integrations.promoteBlocked'));
      } else {
        if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.promoteFailed'));
      }
    } finally {
      setPromotingType(null);
    }
  };

  const handleSetProductionOwner = async (type) => {
    if (!ownerUserId) {
      if(mounted.current)toast.error(t('businessHub.integrations.productionOwnerRequired'));
      return;
    }
    try {
      setSettingOwnerType(type);
      await api.post(`/businesses/${businessId}/integrations/${type}/production-owner`, { user_id: ownerUserId });
      if(mounted.current)toast.success(t('businessHub.integrations.productionOwnerSet'));
      setOwnerUserId('');
      await loadIntegrations();
    } catch (error) {
      if (error.response?.data?.code === 'production_owner_already_set') {
        if(mounted.current)toast.error(t('businessHub.integrations.productionOwnerAlreadySet'));
      } else {
        if(mounted.current)toast.error(error.response?.data?.error || t('businessHub.integrations.productionOwnerFailed'));
      }
    } finally {
      setSettingOwnerType(null);
    }
  };

  if (loading || readError) {
    return <section className="bi-container" aria-busy={loading} data-private>
      <h3>{t('businessHub.integrations.title')}</h3>
      {loading ? <div className="bi-loading" role="status">{t('businessHub.integrations.loading')}</div> :
        <div className="bi-read-error" role="alert"><p>{t('businessHub.integrations.toastLoadFail')}</p>
          <button type="button" className="bi-btn-secondary" onClick={loadIntegrations} data-track-private>{t('common.retry')}</button></div>}
      {newWebhookSecret && <div className="bi-webhook-form-container"><h4>{t('businessHub.integrations.webhookSecretShownOnce')}</h4>
        <p>{t('businessHub.integrations.webhookSecretHint')}</p><div className="bi-setting-value"><code>{newWebhookSecret}</code>
          <button type="button" className="bi-btn-copy" aria-label={t('common.copy')} onClick={() => copyToClipboard(newWebhookSecret)} data-track-private><Copy size={16}/></button></div>
        <button type="button" className="bi-btn-secondary" onClick={() => setNewWebhookSecret('')} data-track-private>{t('businessHub.integrations.hideWebhookSecret')}</button></div>}
      {newApiKey && <div className="bi-webhook-form-container"><h4>{t('businessHub.integrations.apiKey')}</h4>
        <p>{t('businessHub.integrations.copyKeyHint')}</p><div className="bi-setting-value"><code>{newApiKey}</code>
          <button type="button" className="bi-btn-copy" aria-label={t('common.copy')} onClick={() => copyToClipboard(newApiKey)} data-track-private><Copy size={16}/></button></div>
        <button type="button" className="bi-btn-secondary" onClick={() => setNewApiKey('')} data-track-private>{t('common.close')}</button></div>}
    </section>;
  }

  return (
    <fieldset className="bi-container bi-control-fieldset" disabled={mutationBusy} aria-busy={mutationBusy} data-private>
      <div className="bi-header">
        <h3>{t('businessHub.integrations.title')}</h3>
      </div>

      <div className={`bi-integration-card bi-stripe-connect-card ${integrations.stripe_ready_for_checkout ? 'enabled' : integrations.stripe_connected ? 'pending' : 'disabled'}`}>
        <div className="bi-integration-header">
          <span className="bi-integration-icon">💳</span>
          <h4>{t('businessHub.integrations.stripeTitle')}</h4>
          <span className={`bi-status-badge ${integrations.stripe_ready_for_checkout ? 'active' : 'inactive'}`}>
            {integrations.stripe_ready_for_checkout ? <Check size={14} /> : <X size={14} />}
            {integrations.stripe_ready_for_checkout
              ? t('businessHub.integrations.stripeReady')
              : integrations.stripe_connected
                ? t('businessHub.integrations.stripeIncomplete')
                : t('businessHub.integrations.notConnected')}
          </span>
        </div>
        <p className="bi-integration-desc">
          {t('businessHub.integrations.stripeDescription', {
            defaultValue: 'Connect Stripe so customers can pay invoices by card. Funds settle to your connected account.',
          })}
        </p>
        <div className="bi-integration-actions">
          {integrations.stripe_account_id && (
            <p className="bi-status-text">
              {t('businessHub.integrations.account')}: {integrations.stripe_account_id}
            </p>
          )}
          {syncLineFor('stripe') && (
            <p className="bi-status-text">{syncLineFor('stripe')}</p>
          )}
          {integrations.stripe_connected && !integrations.stripe_ready_for_checkout && (
            <p className="bi-status-text bi-stripe-warning">
              {t('businessHub.integrations.stripeChargesDisabled', {
                defaultValue: 'Stripe is connected but card charges are not enabled yet. Finish requirements in Stripe to accept invoice card payments.',
              })}
            </p>
          )}
          {integrations.stripe_ready_for_checkout ? (
            <button
              type="button"
              className="bi-btn-danger"
              onClick={()=>runMutation(handleDisconnectStripe)}
              disabled={savingIntegration === 'stripe'} data-track="ui.f5d8f073bf.1"
            >
              {savingIntegration === 'stripe' ? t('businessHub.integrations.saving') : t('businessHub.integrations.disconnectStripe')}
            </button>
          ) : integrations.stripe_connected ? (
            <button
              type="button"
              className="bi-btn-primary"
              onClick={()=>runMutation(handleFinishStripeSetup)}
              disabled={savingIntegration === 'stripe'} data-track="ui.f5d8f073bf.2"
            >
              {savingIntegration === 'stripe' ? t('businessHub.integrations.saving') : t('businessHub.integrations.stripeFinishInStripe')}
            </button>
          ) : (
            <button
              type="button"
              className="bi-btn-primary"
              onClick={()=>runMutation(handleConnectStripe)}
              disabled={savingIntegration === 'stripe'} data-track="ui.f5d8f073bf.3"
            >
              {savingIntegration === 'stripe' ? t('businessHub.integrations.saving') : t('businessHub.integrations.connectStripe')}
            </button>
          )}
        </div>
      </div>

      <div className="bi-integrations-grid">
        {INTEGRATIONS.map(integration => {
          const isEnabled = integrations[integration.status_field];
          const connected=integration.id==='calendar'?integrations.calendar_connected===true:false;
          const badgeText=integration.id==='calendar'?(connected?t('businessHub.integrations.connected'):integrations.calendar_setup_status==='setup_requested'?t('businessHub.integrations.setupPending'):t('businessHub.integrations.notConnected')):isEnabled?t('businessHub.integrations.enabledUnverified'):t('businessHub.integrations.notConnected');
          const syncLine = integration.id === 'sms'
            ? syncLineFor('sms_notifications')
            : integration.id === 'calendar'
              ? syncLineFor('google_calendar')
              : null;
          return (
            <div key={integration.id} className={`bi-integration-card ${connected ? 'enabled' : isEnabled ? 'pending' : 'disabled'}`}>
              <div className="bi-integration-header">
                <span className="bi-integration-icon">{integration.icon}</span>
                <h4>{t(`businessHub.integrations.cardNames.${integration.nameKey}`)}</h4>
                <span className={`bi-status-badge ${connected ? 'active' : 'inactive'}`}>
                  {connected ? <Check size={14} /> : null}
                  {badgeText}
                </span>
              </div>
              <p className="bi-integration-desc">{integration.id==='calendar'?t('businessHub.integrations.calendarRequestOnly'):t(`businessHub.integrations.cards.${integration.id}.description`, { defaultValue: integration.description })}</p>
              {syncLine && (
                <p className="bi-status-text">{syncLine}</p>
              )}

              {integration.id === 'webhooks' && (
                <div className="bi-integration-actions">
                  <p className="bi-status-text">
                    {webhooksLoading?t('common.loading'):webhookReadError?t('common.sectionLoadFailed'):t('businessHub.integrations.webhooksConfigured', {count:webhooks.filter(w=>w.environment!=='test').length})}
                  </p>
                  {integrations.webhook_health && (
                    <p className="bi-status-text">
                      {t('businessHub.integrations.failedLast24h', { count: integrations.webhook_health.failed_24h })}
                    </p>
                  )}
                  <button type="button"
                    onClick={() => setShowWebhookForm(!showWebhookForm)} aria-expanded={showWebhookForm}
                    className="bi-btn-secondary" data-track="ui.f5d8f073bf.4"
                  >
                    <Plus size={16} /> {t('businessHub.integrations.addWebhook')}
                  </button>
                </div>
              )}

              {integration.id === 'sms' && (
                <div className="bi-integration-actions">
                  <p className="bi-status-text">
                    {isEnabled ? t('businessHub.integrations.smsEnabled') : t('businessHub.integrations.smsPrompt')}
                  </p>
                  <button type="button"
                    className={isEnabled ? 'bi-btn-danger' : 'bi-btn-primary'}
                    onClick={()=>runMutation(handleToggleSms)}
                    disabled={savingIntegration === 'sms'} data-track="ui.f5d8f073bf.5"
                  >
                    {savingIntegration === 'sms' ? t('businessHub.integrations.saving') : (isEnabled ? t('businessHub.integrations.disableSms') : t('businessHub.integrations.enableSms'))}
                  </button>
                </div>
              )}

              {integration.id === 'calendar' && (
                <div className="bi-integration-actions">
                  <p className="bi-status-text">
                    {integrations.calendar_setup_status === 'setup_requested'
                      ? t('businessHub.integrations.calendarSetupRequested')
                      : isEnabled ? t('businessHub.integrations.calendarSyncRequested') : t('businessHub.integrations.calendarSetupPrompt')}
                  </p>
                  <button type="button"
                    className="bi-btn-primary"
                    onClick={()=>runMutation(handleRequestCalendarSetup)}
                    disabled={savingIntegration === 'calendar'||integrations.calendar_setup_status==='setup_requested'||connected} data-track="ui.f5d8f073bf.6"
                  >
                    <Settings size={16} /> {savingIntegration === 'calendar' ? t('businessHub.integrations.saving') : t('businessHub.integrations.requestSetup')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Group 19 slice 5: environments, promotion, versions, production owner. */}
      <div className="bi-settings-section">
        <h4>{t('businessHub.integrations.environmentsTitle')}</h4>
        <p className="bi-status-text">{t('businessHub.integrations.environmentsDescription')}</p>
        {integrations.integrations_health == null ? <div className="bi-read-error" role="alert"><p>{t('common.sectionLoadFailed')}</p><button type="button" className="bi-btn-secondary" onClick={loadIntegrations} data-track-private>{t('common.retry')}</button></div> : healthRows.length === 0 ? (
          <p className="bi-status-text">{t('businessHub.integrations.environmentsEmpty')}</p>
        ) : (
          <div className="bi-webhooks-list">
            {healthRows.map((row) => (
              <div key={row.id} className="bi-webhook-item">
                <div className="bi-webhook-info">
                  <p className="bi-webhook-url">
                    {row.integration_type}
                    {' '}
                    <span className={`bi-status-badge ${row.environment === 'test' ? 'inactive' : 'active'}`}>
                      {t(`businessHub.integrations.environment${row.environment === 'test' ? 'Test' : 'Production'}`)}
                    </span>
                  </p>
                  <p className="bi-webhook-status">
                    {row.is_connected ? t('businessHub.integrations.connected') : t('businessHub.integrations.notConnected')}
                    {row.last_test ? ` - ${t(`businessHub.integrations.${{ passed: 'testStatusPassed', failed: 'testStatusFailed', untestable: 'testStatusUntestable' }[row.last_test.status] || 'testStatusUntestable'}`)}` : ''}
                  </p>
                  <p className="bi-webhook-status">
                    {row.production_owner_id
                      ? t('businessHub.integrations.productionOwnerLine', { role: row.production_owner_role, id: row.production_owner_id })
                      : t('businessHub.integrations.productionOwnerNotSet')}
                  </p>
                </div>
                <div className="bi-integration-actions">
                  {row.environment === 'production' && !testRowFor(row.integration_type) && (
                    <button
                      type="button"
                      onClick={()=>runMutation(()=>handleCreateTestWorkspace(row.integration_type))}
                      disabled={creatingTestType === row.integration_type}
                      className="bi-btn-secondary" data-track="ui.f5d8f073bf.24"
                    >
                      {creatingTestType === row.integration_type ? t('businessHub.integrations.saving') : t('businessHub.integrations.createTestWorkspace')}
                    </button>
                  )}
                  {row.environment === 'production' && !row.production_owner_id && (
                    <span className="bi-owner-picker">
                      {ownerOptions.length > 0 ? (
                        <select value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)} aria-label={t('businessHub.integrations.productionOwnerPick')}>
                          <option value="">{t('businessHub.integrations.productionOwnerPick')}</option>
                          {ownerOptions.map((option) => (
                            <option key={option.id} value={option.id}>{option.label} ({option.role})</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={ownerUserId}
                          onChange={(e) => setOwnerUserId(e.target.value)}
                          placeholder={t('businessHub.integrations.productionOwnerIdPlaceholder')}
                          aria-label={t('businessHub.integrations.productionOwnerPick')}
                        />
                      )}
                      <button
                        type="button"
                        onClick={()=>runMutation(()=>handleSetProductionOwner(row.integration_type))}
                        disabled={settingOwnerType === row.integration_type || !ownerUserId}
                        className="bi-btn-secondary" data-track="ui.f5d8f073bf.25"
                      >
                        {settingOwnerType === row.integration_type ? t('businessHub.integrations.saving') : t('businessHub.integrations.setProductionOwner')}
                      </button>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleLoadVersions(row.integration_type, row.environment)}
                    className="bi-btn-secondary" data-track="ui.f5d8f073bf.26"
                  >
                    {t('businessHub.integrations.viewVersions')}
                  </button>
                  {row.environment === 'test' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleLoadChecklist(row.integration_type)}
                        disabled={checklistLoading}
                        className="bi-btn-secondary" data-track="ui.f5d8f073bf.27"
                      >
                        {t('businessHub.integrations.viewChecklist')}
                      </button>
                      <button
                        type="button"
                        onClick={()=>runMutation(()=>handlePromote(row.integration_type))}
                        disabled={promotingType === row.integration_type}
                        className="bi-btn-primary" data-track="ui.f5d8f073bf.28"
                      >
                        {promotingType === row.integration_type ? t('businessHub.integrations.saving') : t('businessHub.integrations.promote')}
                      </button>
                    </>
                  )}
                  {row.environment === 'production' && testRowFor(row.integration_type) && (
                    <button
                      type="button"
                      onClick={() => handleCompareEnvironments(row.integration_type)}
                      disabled={comparing}
                      className="bi-btn-secondary" data-track="ui.f5d8f073bf.29"
                    >
                      {t('businessHub.integrations.compareEnvironments')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {checklistLoading && <p className="bi-loading" role="status">{t('businessHub.integrations.loading')}</p>}
        {checklistError && <div className="bi-read-error" role="alert"><p>{t('businessHub.integrations.checklistLoadFailed')}</p><button type="button" className="bi-btn-secondary" onClick={() => handleLoadChecklist(checklistError)} data-track-private>{t('common.retry')}</button></div>}
        {checklist && (
          <div className="bi-webhook-form-container">
            <h4>{t('businessHub.integrations.checklistTitle', { type: checklist.type })}</h4>
            <ul className="bi-delivery-list">
              {(checklist.checks || []).map((check) => (
                <li key={check.key} className="bi-delivery-item">
                  <span>{check.status === 'passed' ? '✓' : check.status === 'failed' ? '✗' : '○'}</span>
                  <span>{t(`businessHub.integrations.checklist.${check.key}`)}</span>
                  <span className="bi-delivery-meta">{check.detail}</span>
                </li>
              ))}
            </ul>
            <p className="bi-status-text">
              {checklist.promotable ? t('businessHub.integrations.checklistPass') : t('businessHub.integrations.checklistFail')}
            </p>
          </div>
        )}
        {versionsType && (
          <div className="bi-webhook-form-container">
            <h4>{t('businessHub.integrations.versionsTitle', { type: versionsType, environment: versionsEnvironment })}</h4>
            {versionsLoading ? (
              <p className="bi-status-text" role="status">{t('businessHub.integrations.loading')}</p>
            ) : versionsError ? (
              <div className="bi-read-error" role="alert"><p>{t('businessHub.integrations.versionsLoadFailed')}</p><button type="button" className="bi-btn-secondary" onClick={() => handleLoadVersions(versionsType, versionsEnvironment)} data-track-private>{t('common.retry')}</button></div>
            ) : versions.length === 0 ? (
              <p className="bi-status-text">{t('businessHub.integrations.versionsEmpty')}</p>
            ) : (
              <>
                <p className="bi-status-text">{t('businessHub.integrations.versionsCount', { count: versionsTotal })}</p>
                <ul className="bi-delivery-list">
                  {versions.map((version) => (
                    <li key={version.version} className="bi-delivery-item">
                      <span>v{version.version}</span>
                      <span className="bi-delivery-meta">{new Date(version.created_at).toLocaleString()}</span>
                      <pre className="bi-delivery-pre">{JSON.stringify(version.config)}</pre>
                    </li>
                  ))}
                </ul>
                <div className="bi-form-group">
                  <label htmlFor="bi-compare-from">{t('businessHub.integrations.compareFrom')}</label>
                  <select id="bi-compare-from" value={compareFrom} onChange={(e) => setCompareFrom(e.target.value)}>
                    <option value="">{t('businessHub.integrations.comparePick')}</option>
                    {versions.map((version) => (
                      <option key={version.version} value={version.version}>v{version.version}</option>
                    ))}
                  </select>
                  <label htmlFor="bi-compare-to">{t('businessHub.integrations.compareTo')}</label>
                  <select id="bi-compare-to" value={compareTo} onChange={(e) => setCompareTo(e.target.value)}>
                    <option value="">{t('businessHub.integrations.comparePick')}</option>
                    {versions.map((version) => (
                      <option key={version.version} value={version.version}>v{version.version}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleCompareVersions}
                    disabled={!compareFrom || !compareTo || comparing}
                    className="bi-btn-secondary" data-track="ui.f5d8f073bf.30"
                  >
                    {t('businessHub.integrations.compare')}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {comparing && <p className="bi-loading" role="status">{t('businessHub.integrations.loading')}</p>}
        {compareError && <div className="bi-read-error" role="alert"><p>{t('businessHub.integrations.compareFailed')}</p><button type="button" className="bi-btn-secondary" onClick={() => readComparison(compareError.type, compareError.params)} data-track-private>{t('common.retry')}</button></div>}
        {compareResult && (
          <div className="bi-webhook-form-container">
            <h4>{t('businessHub.integrations.compareTitle')}</h4>
            <p className="bi-status-text">
              {t('businessHub.integrations.compareFromTo', { from: compareResult.from.version, to: compareResult.to.version })}
            </p>
            {compareResult.diff.added.length === 0 && compareResult.diff.removed.length === 0 && compareResult.diff.changed.length === 0 ? (
              <p className="bi-status-text">{t('businessHub.integrations.compareNoChanges')}</p>
            ) : (
              <div className="bi-delivery-list">
                {compareResult.diff.added.map((entry) => (
                  <p key={`added-${entry.key}`} className="bi-delivery-item">+ {entry.key}: {JSON.stringify(entry.value)}</p>
                ))}
                {compareResult.diff.removed.map((entry) => (
                  <p key={`removed-${entry.key}`} className="bi-delivery-item">- {entry.key}: {JSON.stringify(entry.value)}</p>
                ))}
                {compareResult.diff.changed.map((entry) => (
                  <p key={`changed-${entry.key}`} className="bi-delivery-item">~ {entry.key}: {JSON.stringify(entry.from)} → {JSON.stringify(entry.to)}</p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {showWebhookForm && (
        <div className="bi-webhook-form-container">
          <h4>{t('businessHub.integrations.addWebhook')}</h4>
          
          <div className="bi-form-group">
            <label htmlFor="bi-webhook-url">{t('businessHub.integrations.webhookUrlRequired')}</label>
            <input
              id="bi-webhook-url"
              type="url"
              value={webhookForm.url}
              onChange={(e) => setWebhookForm({ ...webhookForm, url: e.target.value })}
              placeholder={t('businessHub.integrations.webhookUrlPlaceholder')}
              required
            />
            <small>{t('businessHub.integrations.webhookUrlHint')}</small>
          </div>

          <div className="bi-form-group">
            <label htmlFor="bi-webhook-environment">{t('businessHub.integrations.webhookEnvironment')}</label>
            <select id="bi-webhook-environment" value={webhookFormEnvironment} onChange={(e) => setWebhookFormEnvironment(e.target.value)}>
              <option value="production">{t('businessHub.integrations.environmentProduction')}</option>
              <option value="test">{t('businessHub.integrations.environmentTest')}</option>
            </select>
            <small>{t('businessHub.integrations.webhookEnvironmentHint')}</small>
          </div>

          <fieldset className="bi-form-group bi-event-fieldset">
            <legend>{t('businessHub.integrations.eventsRequired')}</legend>
            <div className="bi-event-checkboxes">
              {WEBHOOK_EVENTS.map(event => (
                <label key={event.id} className="bi-checkbox-label">
                  <input
                    type="checkbox"
                    checked={webhookForm.events.includes(event.id)}
                    onChange={() => toggleWebhookEvent(event.id)} data-track="ui.f5d8f073bf.7"
                  />
                  <span className="bi-checkbox-text">
                    <strong>{t(`businessHub.integrations.events.${event.nameKey}`)}</strong>
                    <span className="bi-event-desc">{t(`businessHub.integrations.events.${event.descriptionKey}`)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="bi-form-buttons">
            <button type="button" onClick={() => setShowWebhookForm(false)} className="bi-btn-cancel" data-track="ui.f5d8f073bf.8">
              {t('common.cancel')}
            </button>
            <button type="button" onClick={()=>runMutation(handleAddWebhook)} className="bi-btn-save" data-track="ui.f5d8f073bf.9">
              {t('businessHub.integrations.createWebhook')}
            </button>
          </div>
        </div>
      )}

      {newWebhookSecret && (
        <div className="bi-webhook-form-container">
          <h4>{t('businessHub.integrations.webhookSecretShownOnce')}</h4>
          <p className="bi-status-text">{t('businessHub.integrations.webhookSecretHint')}</p>
          <div className="bi-setting-value">
            <code>{newWebhookSecret}</code>
            <button type="button"
              onClick={() => copyToClipboard(newWebhookSecret)}
              className="bi-btn-copy"
              aria-label={t('common.copy')} data-track="ui.f5d8f073bf.14"
            >
              <Copy size={14} />
            </button>
          </div>
          <div className="bi-form-buttons">
            <button type="button" onClick={() => setNewWebhookSecret('')} className="bi-btn-cancel" data-track="ui.f5d8f073bf.15">
              {t('businessHub.integrations.hideWebhookSecret')}
            </button>
          </div>
        </div>
      )}

      <div className="bi-webhooks-list">
          <h4>{t('businessHub.integrations.activeWebhooks')}</h4>
          {webhooksLoading&&<p role="status">{t('common.loading')}</p>}
          {webhookReadError&&<div role="alert"><p>{t('common.sectionLoadFailed')}</p><button type="button" onClick={loadIntegrations} data-track-private>{t('common.retry')}</button></div>}
          {!webhooksLoading&&!webhookReadError&&!webhooks.length && <p className="bi-empty">{t('businessHub.integrations.webhooksConfigured',{count:0})}</p>}
          {!webhookReadError&&!webhooksLoading&&webhooks.map(webhook => (
            <div key={webhook.id} className="bi-webhook-item">
              <div className="bi-webhook-info">
                <p className="bi-webhook-url">
                  {webhook.url}
                  <button type="button"
                    onClick={() => copyToClipboard(webhook.url)}
                    className="bi-btn-copy"
                    aria-label={t('businessHub.integrations.copyUrl')} data-track="ui.f5d8f073bf.10"
                  >
                    <Copy size={14} />
                  </button>
                </p>
                <p className="bi-webhook-status">
                  {t(`businessHub.integrations.environment${webhook.environment === 'test' ? 'Test' : 'Production'}`)}
                </p>
                <p className="bi-webhook-events">
                  <strong>{t('businessHub.integrations.eventsLabel')}:</strong> {t('businessHub.integrations.subscribed', { count: webhook.events.length })}
                </p>
                {webhook.secret_last4 && (
                  <p className="bi-webhook-status">
                    {t('businessHub.integrations.webhookSecretMasked', { last4: webhook.secret_last4 })}
                  </p>
                )}
                <p className="bi-webhook-status">
                  {t('businessHub.integrations.lastDelivery')}: {webhook.last_delivery_at ? new Date(webhook.last_delivery_at).toLocaleDateString() : t('businessHub.integrations.never')}
                </p>
                <p className="bi-webhook-status">
                  {t(`businessHub.integrations.${HEALTH_LABELS[webhook.health] || 'healthNeverDelivered'}`)}
                  {webhook.failed_count_24h > 0 ? ` - ${t('businessHub.integrations.failedLast24h', { count: webhook.failed_count_24h })}` : ''}
                </p>
                {webhook.last_error && (
                  <p className="bi-webhook-status">
                    {t('businessHub.integrations.lastError')}: {webhook.last_error}
                  </p>
                )}
                {webhook.last_success_at && (
                  <p className="bi-webhook-status">
                    {t('businessHub.integrations.lastSuccess')}: {new Date(webhook.last_success_at).toLocaleDateString()}
                  </p>
                )}
              </div>
              <button type="button"
                onClick={()=>runMutation(()=>handleRotateWebhookSecret(webhook.id))}
                className="bi-btn-test"
                disabled={rotatingWebhookId === webhook.id || !webhook.rotation_version}
                aria-label={t('businessHub.integrations.rotateWebhookSecret')} data-track="ui.f5d8f073bf.16"
              >
                <RefreshCw size={14} /> {t('businessHub.integrations.rotateWebhookSecret')}
              </button>
              <button type="button"
                onClick={()=>runMutation(()=>handleTestWebhook(webhook.id))}
                className="bi-btn-test"
                disabled={testingWebhookId === webhook.id}
                aria-label={t('businessHub.integrations.testWebhook')} data-track="ui.f5d8f073bf.11"
              >
                {t('businessHub.integrations.testWebhook')}
              </button>
              <button type="button"
                onClick={()=>runMutation(()=>handleDeleteWebhook(webhook.id))}
                className="bi-btn-delete"
                aria-label={t('businessHub.integrations.deleteWebhook')} data-track="ui.f5d8f073bf.12"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>

      {webhooks.length > 0 && (
        <div className="bi-webhooks-list">
          <h4>{t('businessHub.integrations.deliveryHistory')}</h4>
          <div className="bi-integration-actions">
            <button type="button" onClick={toggleHistory} aria-expanded={showHistory} className="bi-btn-secondary" data-track="ui.f5d8f073bf.17">
              {showHistory ? t('businessHub.integrations.hideDeliveryHistory') : t('businessHub.integrations.viewDeliveryHistory')}
            </button>
          </div>
          {showHistory && (
            <>
              <div className="bi-delivery-filters">
                <label>
                  {t('businessHub.integrations.filterWebhook')}
                  <select value={deliveryFilters.webhookId} onChange={(e) => applyDeliveryFilter({ webhookId: e.target.value })}>
                    <option value="">{t('businessHub.integrations.filterAll')}</option>
                    {webhooks.map((w) => (
                      <option key={w.id} value={w.id}>{w.url}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('businessHub.integrations.filterStatus')}
                  <select
                    value={deliveryFilters.status}
                    onChange={(e) => applyDeliveryFilter({ status: e.target.value, failedOnly: false })}
                    disabled={deliveryFilters.failedOnly}
                  >
                    <option value="">{t('businessHub.integrations.filterAll')}</option>
                    <option value="pending">{t('businessHub.integrations.statusPending')}</option>
                    <option value="delivered">{t('businessHub.integrations.statusDelivered')}</option>
                    <option value="failed">{t('businessHub.integrations.statusFailed')}</option>
                  </select>
                </label>
                <label>
                  {t('businessHub.integrations.filterCategory')}
                  <select value={deliveryFilters.category} onChange={(e) => applyDeliveryFilter({ category: e.target.value })}>
                    <option value="">{t('businessHub.integrations.filterAll')}</option>
                    <option value="auth">{t('businessHub.integrations.categoryAuth')}</option>
                    <option value="provider">{t('businessHub.integrations.categoryProvider')}</option>
                    <option value="payload">{t('businessHub.integrations.categoryPayload')}</option>
                    <option value="timeout">{t('businessHub.integrations.categoryTimeout')}</option>
                    <option value="config">{t('businessHub.integrations.categoryConfig')}</option>
                  </select>
                </label>
                <label className="bi-checkbox-label">
                  <input
                    type="checkbox"
                    checked={deliveryFilters.failedOnly}
                    onChange={(e) => applyDeliveryFilter({ failedOnly: e.target.checked, status: '' })} data-track="ui.f5d8f073bf.18"
                  />
                  <span>{t('businessHub.integrations.failedOnly')}</span>
                </label>
              </div>
              {deliveryLoading ? (
                <p className="bi-status-text" role="status">{t('businessHub.integrations.loading')}</p>
              ) : deliveryError ? (
                <div className="bi-read-error" role="alert"><p>{t('businessHub.integrations.deliveryLoadFail')}</p><button type="button" className="bi-btn-secondary" onClick={() => loadDeliveries(requestedDeliveryPage, deliveryFilters)} data-track-private>{t('common.retry')}</button></div>
              ) : deliveries.length === 0 ? (
                <p className="bi-status-text">{t('businessHub.integrations.deliveryEmpty')}</p>
              ) : (
                <div className="bi-delivery-list">
                  {deliveries.map((delivery) => (
                    <button
                      key={delivery.id}
                      type="button"
                      className="bi-delivery-item"
                      onClick={() => openDeliveryReceipt(delivery.id)} data-track="ui.f5d8f073bf.19"
                    >
                      <span className="bi-delivery-event">
                        {delivery.event_type}
                        {delivery.is_test ? ` (${t('businessHub.integrations.deliveryIsTest')})` : ''}
                      </span>
                      <span className="bi-delivery-url">{delivery.webhook_url}</span>
                      <span className={`bi-status-badge ${delivery.status === 'delivered' ? 'active' : 'inactive'}`}>
                        {t(`businessHub.integrations.${STATUS_LABELS[delivery.status] || 'statusPending'}`)}
                      </span>
                      <span className="bi-delivery-meta">
                        {t('businessHub.integrations.deliveryAttempts', { count: delivery.attempt_number })} - {new Date(delivery.created_at).toLocaleDateString()}
                        {delivery.http_status_code ? ` - ${delivery.http_status_code}` : ''}
                      </span>
                      {delivery.error_category && (
                        <span className="bi-delivery-meta">
                          {t(`businessHub.integrations.${CATEGORY_LABELS[delivery.error_category]}`)}
                        </span>
                      )}
                      {delivery.error_message && (
                        <span className="bi-delivery-error">{delivery.error_message}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {!deliveryLoading && !deliveryError && <div className="bi-form-buttons">
                <span className="bi-status-text">{t('businessHub.integrations.deliveryPage', { page: deliveryPage })}</span>
                <button type="button"
                  className="bi-btn-secondary"
                  disabled={deliveryPage <= 1 || deliveryLoading}
                  onClick={() => loadDeliveries(deliveryPage - 1, deliveryFilters)} data-track="ui.f5d8f073bf.20"
                >
                  {t('businessHub.integrations.deliveryPrev')}
                </button>
                <button type="button"
                  className="bi-btn-secondary"
                  disabled={deliveries.length < 20 || deliveryTotal <= deliveryPage * 20 || deliveryLoading}
                  onClick={() => loadDeliveries(deliveryPage + 1, deliveryFilters)} data-track="ui.f5d8f073bf.21"
                >
                  {t('businessHub.integrations.deliveryNext')}
                </button>
              </div>}
              {receiptId !== null && (
                <div className="bi-webhook-form-container">
                  <h4>{t('businessHub.integrations.deliveryReceipt')}</h4>
                  {loadingReceipt ? (
                    <p className="bi-status-text" role="status">{t('businessHub.integrations.loading')}</p>
                  ) : receiptError ? (
                    <div className="bi-read-error" role="alert"><p>{t('businessHub.integrations.deliveryLoadFail')}</p><button type="button" className="bi-btn-secondary" onClick={() => openDeliveryReceipt(receiptId)} data-track-private>{t('common.retry')}</button><button type="button" className="bi-btn-cancel" onClick={closeReceipt} data-track-private>{t('common.close')}</button></div>
                  ) : selectedDelivery ? (
                    <>
                      <p className="bi-webhook-status">{t('businessHub.integrations.deliveryEvent')}: {selectedDelivery.event_type}</p>
                      <p className="bi-webhook-status">{selectedDelivery.webhook_url}</p>
                      <p className="bi-webhook-status">
                        {t(`businessHub.integrations.${STATUS_LABELS[selectedDelivery.status] || 'statusPending'}`)} - {t('businessHub.integrations.deliveryAttempts', { count: selectedDelivery.attempt_number })}
                      </p>
                      <p className="bi-webhook-status">
                        {t('businessHub.integrations.deliveryQueued')}: {new Date(selectedDelivery.created_at).toLocaleString()}
                      </p>
                      {selectedDelivery.completed_at && (
                        <p className="bi-webhook-status">
                          {t('businessHub.integrations.deliveryCompleted')}: {new Date(selectedDelivery.completed_at).toLocaleString()}
                        </p>
                      )}
                      {selectedDelivery.next_retry_at && (
                        <p className="bi-webhook-status">
                          {t('businessHub.integrations.deliveryNextRetry')}: {new Date(selectedDelivery.next_retry_at).toLocaleString()}
                        </p>
                      )}
                      {selectedDelivery.http_status_code !== null && selectedDelivery.http_status_code !== undefined && (
                        <p className="bi-webhook-status">
                          {t('businessHub.integrations.deliveryResponse')}: {selectedDelivery.http_status_code}
                        </p>
                      )}
                      {selectedDelivery.response_body && (
                        <pre className="bi-delivery-pre">{selectedDelivery.response_body}</pre>
                      )}
                      {selectedDelivery.error_message && (
                        <p className="bi-webhook-status">
                          {t('businessHub.integrations.deliveryError')}: {selectedDelivery.error_message}
                        </p>
                      )}
                      {selectedDelivery.error_category && (
                        <p className="bi-webhook-status">
                          {t('businessHub.integrations.filterCategory')}: {t(`businessHub.integrations.${CATEGORY_LABELS[selectedDelivery.error_category]}`)}
                        </p>
                      )}
                      {selectedDelivery.headers_sent ? (
                        <>
                          <p className="bi-webhook-status">{t('businessHub.integrations.deliveryHeaders')}:</p>
                          <pre className="bi-delivery-pre">
                            {Object.entries(selectedDelivery.headers_sent).map(([key, value]) => `${key}: ${value}`).join('\n')}
                          </pre>
                        </>
                      ) : (
                        <p className="bi-webhook-status">{t('businessHub.integrations.signatureUnavailable')}</p>
                      )}
                      <div className="bi-form-buttons">
                        <button type="button" onClick={closeReceipt} className="bi-btn-cancel" data-track="ui.f5d8f073bf.22">
                          {t('common.close')}
                        </button>
                        {selectedDelivery.status !== 'delivered' && (
                          <button type="button"
                            onClick={()=>runMutation(()=>handleReplayDelivery(selectedDelivery.id))}
                            className="bi-btn-save"
                            disabled={replayingDeliveryId === selectedDelivery.id} data-track="ui.f5d8f073bf.23"
                          >
                            {t('businessHub.integrations.deliveryReplay')}
                          </button>
                        )}
                      </div>
                    </>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="bi-settings-section">
        <h4>{t('businessHub.integrations.apiSettings')}</h4>
        
        <div className="bi-setting-item">
          <div className="bi-setting-info">
            <h5>{t('businessHub.integrations.apiKey')}</h5>
            <p>{newApiKey ? t('businessHub.integrations.copyKeyHint') : t('businessHub.integrations.apiKeyHint')}</p>
          </div>
          <div className="bi-setting-value">
            <code>{newApiKey || integrations.api_key_masked || t('businessHub.integrations.noApiKey')}</code>
            <button type="button"
              onClick={() => copyToClipboard(newApiKey || '')}
              className="bi-btn-copy"
              disabled={!newApiKey}
              aria-label={t('common.copy')}
              title={newApiKey ? undefined : t('businessHub.integrations.maskedKeyNoCopy')} data-track="ui.f5d8f073bf.12"
            >
              <Copy size={14} />
            </button>
            {newApiKey && <button type="button" className="bi-btn-cancel" onClick={() => setNewApiKey('')} data-track-private>{t('common.close')}</button>}
          </div>
        </div>

        <div className="bi-setting-item">
          <div className="bi-setting-info">
            <h5>{t('businessHub.integrations.regenerateApiKey')}</h5>
            <p>{t('businessHub.integrations.regenerateApiKeyHint')}</p>
            {Array.isArray(integrations.grace_api_keys) && integrations.grace_api_keys.length > 0
              ? integrations.grace_api_keys.map((graceKey) => (
                <p key={`${graceKey.api_key_masked}-${graceKey.expires_at}`}>
                  {t('businessHub.integrations.previousKeyValidUntil', {
                    key: graceKey.api_key_masked,
                    until: new Date(graceKey.expires_at).toLocaleString(),
                  })}
                </p>
              ))
              : integrations.previous_api_key_masked && integrations.previous_api_key_expires_at && (
                <p>{t('businessHub.integrations.previousKeyValidUntil', {
                  key: integrations.previous_api_key_masked,
                  until: new Date(integrations.previous_api_key_expires_at).toLocaleString(),
                })}</p>
              )}
          </div>
          <button type="button"
            onClick={()=>runMutation(handleRegenerateApiKey)}
            className="bi-btn-secondary"
            disabled={savingIntegration === 'api-key'} data-track="ui.f5d8f073bf.13"
          >
            <RefreshCw size={16} /> {savingIntegration === 'api-key' ? t('businessHub.integrations.regenerating') : t('businessHub.integrations.regenerate')}
          </button>
        </div>
      </div>
    </fieldset>
  );
}
