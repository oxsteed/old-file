import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../hooks/useAuth';
import { useHasGrant } from '../../lib/GrantGuard';
import { creditAdminScopeKey, creditAdminEpoch, creditAdminCurrent } from '../../lib/creditPolicySurface';
import { useCreditDialogFocusTrap } from './oxsteedCredit/shared';
import '../../../styles/CreditAdminExperience.css';
import '../../../styles/CreditAdminPolicyPages.css';
import { CreditCard, RefreshCw } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { createStableIdempotencyKeyStore } from './creditIdempotency';
import { formatCreditDateTime } from '../../../lib/creditDateTime';
import { safeCreditErrorMessage } from '../../../lib/creditErrors';
import AddressAutocomplete from '../../../components/AddressAutocomplete';
import ConfirmDialog from '../../lib/ConfirmDialog';
import CardHistory from '../../../components/credit/CardHistory';
import CreditPrintTerminals from './CreditPrintTerminals';

const CARD_STATUSES = ['pending', 'active', 'frozen', 'lost', 'stolen', 'revoked', 'expired'];
const CARD_TYPES = ['virtual', 'physical'];
const FULFILLMENT_ORDER = ['pending', 'printed', 'shipped', 'delivered'];
const CARD_PAGE_SIZE = 50;
const fetchCardHistory = (cardId, offset) => adminApi.get(`/admin/super/oxsteed-credit/cards/${cardId}/history`, { params: { offset, limit: 25 } }).then(response => response.data);

function statusClass(status) {
  if (status === 'active') return 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald';
  if (status === 'pending') return 'border-line-sky-500/65 bg-sky-500/10 text-fg-sky';
  if (status === 'frozen') return 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber';
  if (['lost', 'stolen', 'revoked', 'expired'].includes(status)) return 'border-line-red-500/65 bg-red-500/10 text-fg-red';
  return 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400';
}

function Badge({ status, t }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${statusClass(status)}`}>{t(`cards.status.${status}`, { defaultValue: status })}</span>;
}

function dateTime(value, t) {
  return formatCreditDateTime(value, value ? t('cards.unknown') : t('cards.notAvailable'), t.lng);
}

function nextFulfillmentStatus(current) {
  const index = FULFILLMENT_ORDER.indexOf(current);
  return index >= 0 && index < FULFILLMENT_ORDER.length - 1 ? FULFILLMENT_ORDER[index + 1] : null;
}

function previousFulfillmentStatus(current) {
  const index = FULFILLMENT_ORDER.indexOf(current);
  return index > 0 ? FULFILLMENT_ORDER[index - 1] : null;
}

const emptyForm = {
  cardType: 'virtual',
  customerId: '',
  currencyCode: 'USD',
  nickname: '',
  reason: '',
  addressLine1: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'US',
};

export default function OxsteedCreditCards(props) {
  const {user}=useAuth();
  return <CardManager key={creditAdminScopeKey(user)} {...props} user={user}/>;
}
function CardManager({ currencyOptions = ['USD'], currencyOptionsReady=true, refreshVersion=0, busy = false, user }) {
  const { t } = useTranslation('credit');
  const grant=useHasGrant('manage_financials');
  const canManage=user?.role==='super_admin'||(user?.role==='admin'&&!grant.loading&&grant.allowed);
  const canManageRef=useRef(canManage);canManageRef.current=canManage;
  const epoch=useRef(creditAdminEpoch()).current,alive=useRef(true),listSeq=useRef(0),mutationLock=useRef(false),stepUpRef=useRef(null);
  const current=()=>alive.current&&creditAdminCurrent(epoch);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;listSeq.current++;stepUpResolverRef.current?.(null);stepUpResolverRef.current=null;}},[]);
  const [fulfillmentTarget, setFulfillmentTarget] = useState(null);
  const [cards, setCards] = useState([]);
  const [loadedScope,setLoadedScope]=useState(null);
  const [listError,setListError]=useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [cardTypeFilter, setCardTypeFilter] = useState('all');
  const [customerFilter, setCustomerFilter] = useState('');
  const [appliedCustomerFilter, setAppliedCustomerFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(emptyForm);
  // One-time secrets (raw credential / activation code) are shown once, right
  // after the mutation that minted them, then discarded from state -- never
  // persisted or refetchable.
  const [revealedSecret, setRevealedSecret] = useState(null);
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());
  // Auth audit item 16: admin card issuance creates a spendable instrument,
  // so the server requires a fresh TOTP step-up challenge (action type
  // 'credit_card_issue') before issue-virtual, issue-physical, and
  // replacement/retry. Prompt first, then post; a 403 step-up failure
  // re-prompts once with a fresh challenge; cancel abandons with no post.
  const STEPUP_ACTION_TYPE = 'credit_card_issue';
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpError, setStepUpError] = useState('');
  const stepUpResolverRef = useRef(null);
  const closeStepUp = (result) => {
    setStepUpOpen(false);setStepUpCode('');setStepUpError('');
    const resolve = stepUpResolverRef.current;
    stepUpResolverRef.current = null;
    if (resolve) resolve(result);
  };
  useEffect(()=>{if(!canManage){setRevealedSecret(null);setFulfillmentTarget(null);closeStepUp(null);}},[canManage]);
  useCreditDialogFocusTrap(stepUpRef,stepUpOpen,()=>closeStepUp(null));
  const promptCardStepUp = async () => {
    if(!current()||!canManageRef.current)return null;
    let challengeId = null;
    try {
      const challengeResponse = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', { actionType: STEPUP_ACTION_TYPE });
      challengeId = challengeResponse.data?.challenge?.id || null;
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('cards.stepup.issueFailed')));
      return null;
    }
    if(!current())return null;
    if (!challengeId) {
      setError(t('cards.stepup.issueFailed'));
      return null;
    }
    const code = await new Promise((resolve) => {
      stepUpResolverRef.current = resolve;
      setStepUpCode('');
      setStepUpError('');
      setStepUpOpen(true);
    });
    if (!current()||!code?.trim()) return null;
    return { stepupChallengeId: challengeId, stepupCode: code.trim() };
  };
  const isStepUpFailure = (err) => err?.response?.status === 403
    && String(err?.response?.data?.code || '').startsWith('credit_stepup_');
  const runSteppedUp = async (action) => {
    const first = await promptCardStepUp();
    if (!first) return null;
    if (!current()||!canManageRef.current) return null;
    try {
      return await action(first);
    } catch (err) {
      if (!isStepUpFailure(err)) throw err;
      const second = await promptCardStepUp();
      if (!second) return null;
    if (!current()||!canManageRef.current) return null;
      return await action(second);
    }
  };

  const scope=JSON.stringify([statusFilter,cardTypeFilter,appliedCustomerFilter,offset]);
  const readCurrent=loadedScope===scope&&!loading&&!listError;
  const load = async () => {
    if(!current())return;
    const seq=++listSeq.current;
    setLoading(true);setListError('');
    try {
      const params = { limit: CARD_PAGE_SIZE, offset };
      if (statusFilter !== 'all') params.status = statusFilter;
      if (cardTypeFilter !== 'all') params.cardType = cardTypeFilter;
      if (appliedCustomerFilter) params.customerId = appliedCustomerFilter;
      const response = await adminApi.get('/admin/super/oxsteed-credit/cards', { params });
      if (!current()||seq!==listSeq.current)return;
      if(!Array.isArray(response.data?.cards))throw new Error('Card list unavailable');
      setCards(response.data.cards);setLoadedScope(scope);
    } catch (err) {
      if(current()&&seq===listSeq.current)setListError(safeCreditErrorMessage(err,t('cards.errors.load')));
    } finally { if(current()&&seq===listSeq.current)setLoading(false); }
  };
  useEffect(() => {setRevealedSecret(null);setFulfillmentTarget(null);load();}, [scope,refreshVersion]);
  useEffect(()=>{if(currencyOptionsReady&&currencyOptions.length&&!currencyOptions.includes(form.currencyCode))setForm(f=>({...f,currencyCode:currencyOptions[0]}));},[currencyOptionsReady,currencyOptions,form.currencyCode]);
  const beginMutation=(requireRead=true)=>{
    if(!canManage||!current()||busy||mutationLock.current||(requireRead&&!readCurrent))return false;
    mutationLock.current=true;setSaving(true);setError('');setNotice('');setRevealedSecret(null);return true;
  };
  const endMutation=()=>{mutationLock.current=false;setSaving(false);};

  const submitIssue = async (event) => {
    event.preventDefault();
    if(!canManage||!currencyOptionsReady||!currencyOptions.includes(form.currencyCode)||!current()||mutationLock.current||busy)return;
    if (!form.customerId.trim()) {
      setError(t('cards.errors.customerUuid'));
      return;
    }
    if (form.cardType === 'physical' && !form.addressLine1.trim()) {
      setError(t('cards.errors.shippingAddress'));
      return;
    }
    if(!beginMutation(false))return;
    try {
      const basePayload = {
        customerId: form.customerId.trim(),
        currencyCode: form.currencyCode,
        nickname: form.nickname.trim() || undefined,
        reason: form.reason.trim() || undefined,
      };
      const isPhysical = form.cardType === 'physical';
      const payload = isPhysical ? {
        ...basePayload,
        shippingAddress: {
          line1: form.addressLine1.trim(),
          city: form.city.trim() || undefined,
          state: form.state.trim() || undefined,
          postalCode: form.postalCode.trim() || undefined,
          country: form.country.trim() || 'US',
        },
      } : basePayload;
      const endpoint = isPhysical
        ? '/admin/super/oxsteed-credit/cards/issue-physical'
        : '/admin/super/oxsteed-credit/cards/issue-virtual';
      const response = await runSteppedUp(async (stepup) => adminApi.post(endpoint, { ...payload, ...stepup }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-card-issue', payload) },
      }));
      if (!response) return;
    if (!current()) return;
      idempotencyKeysRef.current.clear('credit-card-issue', payload);
      const card = response.data?.card;
      if (card?.credential) {
        setRevealedSecret({ type: 'credential', value: card.credential, cardId: card.id });
      }
      setNotice(response.data?.replayed
        ? t('cards.adminSuccess.alreadyIssued')
        : isPhysical
        ? t('cards.adminSuccess.physicalCreated')
          : t('cards.adminSuccess.virtualIssued'));
      setForm({...emptyForm,currencyCode:currencyOptions.includes('USD')?'USD':currencyOptions[0]});
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('cards.errors.issue')));
    } finally {
      endMutation();
    }
  };

  const submitFulfillment = async (card, target) => {
    if(!target||!cards.some(c=>c.id===card.id)||!beginMutation())return;
    try {
      const payload = { fulfillmentStatus: target };
      const response = await adminApi.post(`/admin/super/oxsteed-credit/cards/${card.id}/fulfillment`, payload, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get(`credit-card-fulfillment-${card.id}`, payload) },
      });
      idempotencyKeysRef.current.clear(`credit-card-fulfillment-${card.id}`, payload);
      if(!current())return;
      const updated = response.data?.card;
      if (updated?.activationCode) {
        setRevealedSecret({ type: 'activationCode', value: updated.activationCode, cardId: card.id });
      }
      setNotice(t('cards.adminSuccess.moved', { status: t(`cards.fulfillment.${target}`, { defaultValue: target }) }));
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('cards.errors.fulfillment')));
      throw err;
    } finally {
      endMutation();
    }
  };

  const revoke = async (card) => {
    if(!canManage||!readCurrent||mutationLock.current||!current())return;
    const reason = window.prompt(t('cards.confirm.revoke', { card: card.credentialLast4 ? t('cards.ending', { last4: card.credentialLast4 }) : card.id }));
    if (reason === null) return;
    if (!reason.trim()) {
      setError(t('cards.errors.revokeReason'));
      return;
    }
    if(!beginMutation())return;
    try {
      const payload = { reason: reason.trim() };
      const response = await adminApi.post(`/admin/super/oxsteed-credit/cards/${card.id}/revoke`, payload, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get(`credit-card-revoke-${card.id}`, payload) },
      });
      if(!current())return;
      idempotencyKeysRef.current.clear(`credit-card-revoke-${card.id}`, payload);
      setNotice(response.data?.replayed ? t('cards.adminSuccess.alreadyRevoked') : t('cards.adminSuccess.revoked'));
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('cards.errors.revoke')));
    } finally {
      endMutation();
    }
  };

  const freeze = async (card) => {
    if(!canManage||!readCurrent||mutationLock.current||!current())return;
    const reason = window.prompt(t('cards.confirm.freeze', { card: card.credentialLast4 ? t('cards.ending', { last4: card.credentialLast4 }) : card.id }));
    if (reason === null) return;
    if (!reason.trim()) {
      setError(t('cards.errors.freezeReason'));
      return;
    }
    if(!beginMutation())return;
    try {
      const payload = { reason: reason.trim() };
      const response = await adminApi.post(`/admin/super/oxsteed-credit/cards/${card.id}/freeze`, payload, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get(`credit-card-freeze-${card.id}`, payload) },
      });
      if(!current())return;
      idempotencyKeysRef.current.clear(`credit-card-freeze-${card.id}`, payload);
      setNotice(response.data?.replayed ? t('cards.adminSuccess.alreadyFrozen') : t('cards.adminSuccess.frozen'));
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('cards.errors.freeze')));
    } finally {
      endMutation();
    }
  };

  return <section className="credit-admin-experience ca-policy-page ca-card ca-card-manager rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5">
    <div className="ca-card-manager-heading flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('cards.adminTitle')}</p>
        <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white"><CreditCard className="h-4 w-4 text-fg-orange-muted" /> {t('cards.adminSubtitle')}</h2>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-fg-gray-muted">
          {t('cards.adminDescription')}
        </p>
      </div>
      <button type="button" onClick={load} disabled={loading || saving || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">
        <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> {t('cards.refresh')}
      </button>
    </div>

    {canManage && current() && <CreditPrintTerminals />}

    {(error || notice || listError) && (
      <div role={error||listError ? 'alert' : 'status'} aria-live="polite" className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-3 text-xs ${error||listError ? 'border-line-red-500/65 bg-red-500/11 text-fg-red' : 'border-line-emerald-500/65 bg-emerald-500/11 text-fg-emerald'}`}>
        <span>{error || listError || notice}</span>
        {(error||listError) && <button type="button" onClick={load} disabled={loading || saving || busy} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('cards.retry')}</button>}
      </div>
    )}

    {revealedSecret && canManage && (
      <div role="alert" aria-live="assertive" className="mt-4 rounded-xl border border-line-orange-500/75 bg-orange-500/11 p-4 text-xs text-fg-orange-strong">
        <p className="font-bold uppercase tracking-[0.12em] text-fg-orange">
          {revealedSecret.type === 'credential' ? t('cards.secretTitle') : t('cards.activationSecretTitle')}
        </p>
        <p className="mt-2 break-all rounded-lg border border-line-orange-500/65 bg-black/30 px-3 py-2 font-mono text-sm text-gray-900 dark:text-white">{revealedSecret.value}</p>
        <p className="mt-2 text-fg-orange/80">
          {revealedSecret.type === 'credential' ? t('cards.adminCredentialDescription') : t('cards.adminActivationDescription')}
        </p>
        <button type="button" className="ca-secondary" onClick={()=>setRevealedSecret(null)} data-track-private>{t('adminClear')}</button>
      </div>
    )}

    {canManage&&<form onSubmit={submitIssue} className="mt-5 grid gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="lg:col-span-2">
        <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.customerUuid')}</span>
        <input required value={form.customerId} onChange={(event) => setForm({ ...form, customerId: event.target.value })} placeholder={t('cards.customerUuidPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
      </label>
      <label>
        <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.cardType')}</span>
        <select value={form.cardType} onChange={(event) => setForm({ ...form, cardType: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
          {CARD_TYPES.map((type) => <option key={type} value={type}>{type === 'virtual' ? t('cards.virtualActiveImmediately') : t('cards.physicalShipsCustomer')}</option>)}
        </select>
      </label>
      <label>
        <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.currency')}</span>
        <select value={form.currencyCode} onChange={(event) => setForm({ ...form, currencyCode: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
          {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>
      <label>
        <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.nicknameOptional')}</span>
        <input value={form.nickname} onChange={(event) => setForm({ ...form, nickname: event.target.value })} placeholder={t('cards.adminNicknamePlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
      </label>
      <label className="lg:col-span-3">
        <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.reasonAudit')}</span>
        <input value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder={t('cards.reasonPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
      </label>

      {form.cardType === 'physical' && <>
        <label className="lg:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.shippingAddressLine1')}</span>
          <AddressAutocomplete
            value={form.addressLine1}
            onChange={(value) => setForm({ ...form, addressLine1: value })}
            onSelect={(place) => setForm((current) => ({
              ...current,
              addressLine1: place.addressLine1 || place.display,
              city: place.city || current.city,
              state: place.state || current.state,
              postalCode: place.zip || current.postalCode,
              country: place.country || current.country,
            }))}
            placeholder={t('cards.shippingAddressLine1')}
            ariaLabel={t('cards.shippingAddressLine1')}
            autoComplete="shipping street-address"
            inputClassName="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
            required
          />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.city')}</span>
          <input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.stateRegion')}</span>
          <input value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.postalCode')}</span>
          <input value={form.postalCode} onChange={(event) => setForm({ ...form, postalCode: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.country')}</span>
          <input value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        </label>
      </>}

      <button disabled={busy || saving || !currencyOptionsReady || !currencyOptions.includes(form.currencyCode)} className="self-end rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85 lg:col-span-1">
        {saving ? t('cards.issuing') : form.cardType === 'physical' ? t('cards.startPhysical') : t('cards.issueVirtual')}
      </button>
    </form>}

    <div className="ca-card-manager-filters mt-5 flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('cards.allCards')}</h3>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <input aria-label={t('cards.filterCustomer')} disabled={saving||busy} value={customerFilter} onChange={(event) => setCustomerFilter(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { setAppliedCustomerFilter(customerFilter.trim()); setOffset(0); } }} placeholder={t('cards.filterCustomer')} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        <button type="button" onClick={() => { setAppliedCustomerFilter(customerFilter.trim()); setOffset(0); }} disabled={loading || saving} className="rounded-lg bg-solid-sky px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('cards.search')}</button>
        <select aria-label={t('cards.cardType')} disabled={saving||busy} value={cardTypeFilter} onChange={(event) => { setCardTypeFilter(event.target.value); setOffset(0); }} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
          <option value="all">{t('cards.allTypes')}</option>
          {CARD_TYPES.map((type) => <option key={type} value={type}>{type === 'virtual' ? t('cards.virtualCard') : t('cards.physicalCard')}</option>)}
        </select>
        <select aria-label={t('cards.statusLabel')} disabled={saving||busy} value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setOffset(0); }} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
          <option value="all">{t('cards.allStatuses')}</option>
          {CARD_STATUSES.map((status) => <option key={status} value={status}>{t(`cards.status.${status}`, { defaultValue: status })}</option>)}
        </select>
        <button type="button" onClick={() => setOffset((current) => Math.max(0, current - CARD_PAGE_SIZE))} disabled={loading || saving || offset === 0} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('cards.previous')}</button>
        <button type="button" onClick={() => setOffset((current) => current + CARD_PAGE_SIZE)} disabled={!readCurrent || saving || busy || cards.length < CARD_PAGE_SIZE} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('cards.next')}</button>
      </div>
    </div>

    <div className="ca-table-wrap ca-table-mobile mt-3 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">
      <table role="table" className="ca-table min-w-[900px] w-full text-left text-xs">
        <thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted">
          <tr>
            <th className="px-3 py-3 font-medium">{t('cards.customer')}</th>
            <th className="px-3 py-3 font-medium">{t('cards.cardType')}</th>
            <th className="px-3 py-3 font-medium">{t('cards.statusLabel')}</th>
            <th className="px-3 py-3 font-medium">{t('cards.fulfillmentLabelPlain')}</th>
            <th className="px-3 py-3 font-medium">{t('cards.currency')}</th><th className="px-3 py-3 font-medium">{t('cards.last4')}</th>
            <th className="px-3 py-3 font-medium">{t('cards.issuedLabel')}</th>
            <th className="px-3 py-3 font-medium">{t('cards.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
          {listError ? <tr><td colSpan="8" className="ca-policy-table-empty">{listError}</td></tr>
            : loading || loadedScope!==scope ? <tr><td colSpan="8" className="px-3 py-10 text-center text-fg-gray-muted">{t('cards.loading')}</td></tr> : !cards.length ? <tr><td colSpan="8" className="px-3 py-10 text-center text-fg-gray-muted">{t('cards.noMatches')}</td></tr>
            : cards.map((card) => {
              const nextStatus = card.cardType === 'physical' ? nextFulfillmentStatus(card.fulfillmentStatus) : null;
              // The server refuses a backward move once the card is active
              // (delivery is then a fact), so the move-back button is only
              // offered while the card is still unactivated.
              const prevStatus = card.cardType === 'physical' && card.status !== 'active' ? previousFulfillmentStatus(card.fulfillmentStatus) : null;
              const canRevoke = ['pending', 'active', 'frozen'].includes(card.status);
              const canFreeze = card.status === 'active';
              return <tr key={card.id}>
                <td data-label={t('cards.customer')} className="px-3 py-3 font-mono text-[10px] text-fg-gray-muted">{card.customerId}</td>
                <td data-label={t('cards.cardType')} className="px-3 py-3 text-gray-900 dark:text-white">{card.cardType === 'virtual' ? t('cards.virtualCard') : t('cards.physicalCard')}{card.nickname ? <p className="mt-1 text-fg-gray">{card.nickname}</p> : null}</td>
                <td data-label={t('cards.statusLabel')} className="px-3 py-3"><Badge status={card.status} t={t} /></td>
                <td data-label={t('cards.fulfillmentLabelPlain')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{card.cardType === 'physical' ? t(`cards.fulfillment.${card.fulfillmentStatus}`, { defaultValue: card.fulfillmentStatus }) : t('cards.notApplicable')}</td>
                <td data-label={t('cards.currency')} className="px-3 py-3">{card.currencyCode??'—'}</td>
                <td data-label={t('cards.last4')} className="px-3 py-3 font-mono text-fg-gray dark:text-gray-400">{card.credentialLast4 || t('cards.last4Empty')}</td>
                <td data-label={t('cards.issuedLabel')} className="px-3 py-3 text-fg-gray-muted">{dateTime(card.issuedAt, t)}</td>
                <td data-label={t('cards.actions')} className="ca-row-actions px-3 py-3">
                  <div className="flex flex-wrap gap-2">
                    {canManage&&nextStatus && <button type="button" onClick={() => setFulfillmentTarget({ card, target: nextStatus })} disabled={saving||busy||!readCurrent} className="rounded-lg border border-line-sky-500/65 px-2.5 py-1.5 text-[11px] font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{t('cards.mark', { status: t(`cards.fulfillment.${nextStatus}`, { defaultValue: nextStatus }) })}</button>}
                    {canManage&&prevStatus && <button type="button" onClick={() => setFulfillmentTarget({ card, target: prevStatus })} disabled={saving||busy||!readCurrent} className="rounded-lg border border-line-amber-500/65 px-2.5 py-1.5 text-[11px] font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('cards.moveBack', { status: t(`cards.fulfillment.${prevStatus}`, { defaultValue: prevStatus }) })}</button>}
                    {canManage&&canFreeze && <button type="button" onClick={() => freeze(card)} disabled={saving||busy||!readCurrent} className="rounded-lg border border-line-amber-500/65 px-2.5 py-1.5 text-[11px] font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('cards.freeze')}</button>}
                    {canManage&&canRevoke && <button type="button" onClick={() => revoke(card)} disabled={saving||busy||!readCurrent} className="rounded-lg border border-line-red-500/65 px-2.5 py-1.5 text-[11px] font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('cards.revoke')}</button>}
                    {card.replacementStatus && <span>{t(`cards.security.replacement.${card.replacementStatus}`)}</span>}
                    {canManage&&card.replacementStatus === 'failed' && <button type="button" disabled={saving||busy||!readCurrent} onClick={async () => {
                      const reason = window.prompt(t('cards.security.retryReason'));
                      if (!reason?.trim()) return;
                      if(!beginMutation())return;
                      try {
                        const result = await runSteppedUp(async (stepup) => adminApi.post(`/admin/super/oxsteed-credit/cards/${card.id}/replacement/retry`, { reason, ...stepup }));
                        if (!result) return;
    if (!current()) return;
                        await load();
                      }
                      catch { setError(t('cards.security.failed')); }
                      finally { endMutation(); }
                    }}>{t('cards.security.retryReplacement')}</button>}
                  </div>
                  <CardHistory cardId={card.id} fetchHistory={fetchCardHistory} admin />
                </td>
              </tr>;
            })}
        </tbody>
      </table>
      <ConfirmDialog open={!!fulfillmentTarget&&canManage&&readCurrent} title={fulfillmentTarget && FULFILLMENT_ORDER.indexOf(fulfillmentTarget.target) < FULFILLMENT_ORDER.indexOf(fulfillmentTarget.card.fulfillmentStatus) ? t('adminOpsAudit.fulfillmentMoveBackTitle') : t('adminOpsAudit.fulfillmentTitle')}
        message={fulfillmentTarget && FULFILLMENT_ORDER.indexOf(fulfillmentTarget.target) < FULFILLMENT_ORDER.indexOf(fulfillmentTarget.card.fulfillmentStatus)
          ? t('adminOpsAudit.fulfillmentMoveBackConfirm', { status: t(`cards.fulfillment.${fulfillmentTarget.target}`) })
          : t('adminOpsAudit.fulfillmentConfirm', { status: t(`cards.fulfillment.${fulfillmentTarget?.target}`) })}
        onConfirm={async () => { await submitFulfillment(fulfillmentTarget.card, fulfillmentTarget.target); setFulfillmentTarget(null); }}
        onClose={() => setFulfillmentTarget(null)} />
    </div>
    {stepUpOpen&&canManage && (
      <div ref={stepUpRef} tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={t('cards.stepup.title')}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!stepUpCode.trim()) { setStepUpError(t('cards.stepup.codeRequired')); return; }
            closeStepUp(stepUpCode.trim());
          }}
          className="w-full max-w-sm rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-5"
        >
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('cards.stepup.title')}</h3>
          <p className="mt-2 text-xs leading-5 text-fg-gray-muted">{t('cards.stepup.body')}</p>
          {stepUpError && <p role="alert" className="mt-3 rounded-lg border border-line-red-500/65 bg-red-500/11 px-3 py-2 text-xs text-fg-red">{stepUpError}</p>}
          <label className="mt-4 block">
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('cards.stepup.codeLabel')}</span>
            <input
              value={stepUpCode}
              onChange={(event) => setStepUpCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
            />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => closeStepUp(null)} className="rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">{t('cards.stepup.cancel')}</button>
            <button type="submit" className="rounded-xl bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">{t('cards.stepup.verify')}</button>
          </div>
        </form>
      </div>
    )}
  </section>;
}
