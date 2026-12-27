import '../../../styles/FoodExperience.css';
import '../../../styles/AdminRestaurantExperience.css';
import './oxsteedCredit/CreditAdminExperience.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { parseOptionalCreditMajorAmount } from '../../../lib/creditCurrency';
import { createStableIdempotencyKeyStore } from './creditIdempotency';
import { SuggestDropdown } from '../../../components/SuggestDropdown';
import '../../lib/suggestDropdownAdmin.css';
import { formatCreditDateTime } from '../../../lib/creditDateTime';
import { partnerDisplayName, localizeCreditStatus } from '../../../lib/creditStatus';
import { safeCreditErrorMessage } from '../../../lib/creditErrors';
import { AdminActionDialog, requestStepupChallengeCode, useCreditDialog, money } from './oxsteedCredit/shared';

const ENTITLEMENT_STATUSES = ['active', 'suspended', 'revoked', 'expired'];
const ENTITLEMENT_PAGE_SIZE = 250;

function dateTime(value, t) {
  return formatCreditDateTime(value, value ? t('statusUnknown') : t('notAvailable'), t.lng);
}

function statusClass(status) {
  if (status === 'active') return 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald';
  if (status === 'suspended') return 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber';
  if (status === 'revoked' || status === 'expired') return 'border-line-red-500/65 bg-red-500/10 text-fg-red';
  return 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400';
}

function Badge({ status }) {
  const { t } = useTranslation('credit');
  return <span className={`credit-admin-badge inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${statusClass(status)}`}>{localizeCreditStatus(status, t)}</span>;
}

export default function OxsteedCreditEntitlements({ agreements = [], customerAccounts = [], currencyMetadata = {}, busy = false }) {
  const { t } = useTranslation('credit');
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [entitlements, setEntitlements] = useState([]);
  const {t: tContact}=useTranslation('common');
  const [exactContactSearch,setExactContactSearch]=useState(false);
  const contactSearchLabel=exactContactSearch?tContact('adminMessages.exactContactSearchPlaceholder'):t('adminAgreementSearchPlaceholder');

  // Typeahead suggestions from the latest loaded entitlement rows.
  const entitlementSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const entitlement of entitlements) {
      if (entitlement.id == null || seen.has(entitlement.id)) continue;
      seen.add(entitlement.id);
      const title = entitlement.customerName || entitlement.customerEmail || String(entitlement.id);
      items.push({ id: entitlement.id, customerId:entitlement.customerId, title, meta: entitlement.customerEmail || entitlement.restaurantName || undefined });
    }
    return items;
  }, [entitlements]);
  const [form, setForm] = useState({ customerId: '', agreementId: '', status: 'active', startsAt: '', endsAt: '', maxTransaction: '', dailyLimit: '', reason: '' });
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [agreementOptions, setAgreementOptions] = useState([]);
  const [agreementSearch, setAgreementSearch] = useState('');
  const [agreementLookupQuery, setAgreementLookupQuery] = useState('');
  const [agreementLookupTotal, setAgreementLookupTotal] = useState(0);
  const [loadingAgreementOptions, setLoadingAgreementOptions] = useState(false);
  const [agreementOptionsError, setAgreementOptionsError] = useState('');
  const [bulkAgreementIds, setBulkAgreementIds] = useState([]);
  const [bulkAgreementRecords, setBulkAgreementRecords] = useState([]);
  const agreementLookupRequestRef = useRef(0);
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());

  const entitlementReadRef = useRef(0);
  const load = async () => {
    const generation = ++entitlementReadRef.current;
    setLoading(true);
    setError('');
    try {
      const params = { limit: ENTITLEMENT_PAGE_SIZE, offset };
      if (statusFilter !== 'all') params.status = statusFilter;
      if (appliedSearch) params.search = appliedSearch;
      const response = await adminApi.get('/admin/super/oxsteed-credit/entitlements', { params });
      if (generation !== entitlementReadRef.current) return;
      if (!Array.isArray(response.data?.entitlements)) throw Error(t('adminUnableLoadAccess'));
      setEntitlements(response.data.entitlements);
      setExactContactSearch(response.data.contact_search?.mode==='exact_email');
      setTotal(Number(response.data?.total ?? response.data.entitlements.length));
      setHasMore(Boolean(response.data?.hasMore));
    } catch (err) {
      if (generation === entitlementReadRef.current) setError(safeCreditErrorMessage(err, t('adminUnableLoadAccess')));
    } finally {
      if (generation === entitlementReadRef.current) setLoading(false);
    }
  };

  const downloadEntitlements = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const params = {};
      if (statusFilter !== 'all') params.status = statusFilter;
      if (appliedSearch) params.search = appliedSearch;
      const response = await adminApi.get('/admin/super/oxsteed-credit/entitlements.csv', { params, responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-entitlements-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminAccessCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminUnableExportAccess')));
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => { load(); return () => { ++entitlementReadRef.current; }; }, [statusFilter, offset, appliedSearch]);

  const visibleEntitlements = entitlements;

  const loadAgreementOptions = async (searchValue) => {
    const requestId = ++agreementLookupRequestRef.current;
    const query = String(searchValue || '').trim();
    setLoadingAgreementOptions(true);
    setAgreementOptionsError('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/agreements', { params: query ? { search: query } : {} });
      if (requestId !== agreementLookupRequestRef.current) return;
      const loadedOptions = response.data?.agreements || [];
      setAgreementOptions(loadedOptions);
      setAgreementLookupTotal(loadedOptions.length);
    } catch (err) {
      if (requestId === agreementLookupRequestRef.current) {
        setAgreementOptionsError(safeCreditErrorMessage(err, t('adminAgreementLookupFailed')));
      }
    } finally {
      if (requestId === agreementLookupRequestRef.current) setLoadingAgreementOptions(false);
    }
  };

  const applyAgreementLookup = () => {
    const query = agreementSearch.trim();
    setAgreementLookupQuery(query);
    loadAgreementOptions(query);
  };

  const clearAgreementLookup = () => {
    agreementLookupRequestRef.current += 1;
    setAgreementSearch('');
    setAgreementLookupQuery('');
    setAgreementOptions([]);
    setAgreementLookupTotal(0);
    setAgreementOptionsError('');
    setLoadingAgreementOptions(false);
  };

  const selectableAgreements = useMemo(() => {
    const activeOptions = agreementLookupQuery ? agreementOptions : agreements;
    const selectedAgreements = [...agreements, ...agreementOptions].filter((agreement) => String(agreement.id) === String(form.agreementId));
    return Array.from(new Map([...activeOptions, ...selectedAgreements].map((agreement) => [String(agreement.id), agreement])).values());
  }, [agreementLookupQuery, agreementOptions, agreements, form.agreementId]);

  const selectedAgreement = useMemo(() => selectableAgreements.find((agreement) => String(agreement.id) === String(form.agreementId)), [form.agreementId, selectableAgreements]);
  const selectedAgreementCurrency = selectedAgreement?.settlementCurrencyCode || selectedAgreement?.currencyCode || 'USD';
  const selectedBulkAgreements = useMemo(
    () => bulkAgreementIds.map((agreementId) => (
      selectableAgreements.find((agreement) => String(agreement.id) === agreementId)
      || bulkAgreementRecords.find((agreement) => String(agreement.id) === agreementId)
    )).filter(Boolean),
    [bulkAgreementIds, bulkAgreementRecords, selectableAgreements]
  );
  const bulkCurrency = useMemo(() => {
    const currencies = [...new Set(selectedBulkAgreements.map((agreement) => agreement.settlementCurrencyCode || agreement.currencyCode || 'USD'))];
    return currencies.length === 1 ? currencies[0] : null;
  }, [selectedBulkAgreements]);
  const limitCurrency = bulkAgreementIds.length
    ? bulkCurrency || t('adminMultipleCurrencies')
    : selectedAgreementCurrency;

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const maxTransaction = parseOptionalCreditMajorAmount(form.maxTransaction, selectedAgreementCurrency, currencyMetadata);
      const dailyLimit = parseOptionalCreditMajorAmount(form.dailyLimit, selectedAgreementCurrency, currencyMetadata);
      if (!maxTransaction.valid || !dailyLimit.valid) {
        setError(t('adminInvalidLimitAmount', { currency: selectedAgreementCurrency }));
        return;
      }
      // ADM-082: entitlement grants confer spending power; require a fresh
      // step-up challenge.
      const stepup = await requestStepupChallengeCode({
        requestDialog, setNotice, setError, t,
        actionType: 'credit_entitlement_upsert',
        description: t('creditStepupConfirmDescription'),
      });
      if (!stepup) return;
      const payload = {
        customerId: form.customerId.trim(),
        status: form.status,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : undefined,
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : undefined,
        maxTransactionCents: maxTransaction.value,
        dailyLimitCents: dailyLimit.value,
        reason: form.reason.trim() || undefined,
        ...stepup,
      };
      const keyPayload = { agreementId: form.agreementId, ...payload };
      const response = await adminApi.post(`/admin/super/oxsteed-credit/agreements/${form.agreementId}/entitlements`, payload, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-entitlement', keyPayload) },
      });
      idempotencyKeysRef.current.clear('credit-entitlement', keyPayload);
      setNotice(response.data?.replayed ? t('adminAccessAlreadyCurrent') : t('adminAccessSavedFor', { restaurant: selectedAgreement?.restaurantName || t('adminSelectedRestaurant') }));
      setForm((current) => ({ ...current, agreementId: '', maxTransaction: '', dailyLimit: '', reason: '' }));
      setBulkAgreementIds([]);
      setBulkAgreementRecords([]);
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminAccessUpdateFailed')));
    } finally {
      setSaving(false);
    }
  };

  const submitBulk = async () => {
    if (!form.customerId.trim() || !form.reason.trim()) {
      setError(t('adminBulkAccessCustomerAndReasonRequired'));
      return;
    }
    if (!bulkAgreementIds.length) {
      setError(t('adminBulkAccessAgreementRequired'));
      return;
    }
    if ((form.maxTransaction.trim() || form.dailyLimit.trim()) && !bulkCurrency) {
      setError(t('adminBulkAccessCurrencyMismatch'));
      return;
    }
    const maxTransaction = parseOptionalCreditMajorAmount(form.maxTransaction, bulkCurrency || 'USD', currencyMetadata);
    const dailyLimit = parseOptionalCreditMajorAmount(form.dailyLimit, bulkCurrency || 'USD', currencyMetadata);
    if (!maxTransaction.valid || !dailyLimit.valid) {
      setError(t('adminInvalidLimitAmount', { currency: bulkCurrency || 'USD' }));
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      // ADM-082: bulk entitlement grants confer spending power across many
      // agreements; require a fresh step-up challenge.
      const stepup = await requestStepupChallengeCode({
        requestDialog, setNotice, setError, t,
        actionType: 'credit_entitlement_upsert',
        description: t('creditStepupConfirmDescription'),
      });
      if (!stepup) return;
      const payload = {
        customerId: form.customerId.trim(),
        agreementIds: bulkAgreementIds,
        status: form.status,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : undefined,
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : undefined,
        maxTransactionCents: maxTransaction.value,
        dailyLimitCents: dailyLimit.value,
        reason: form.reason.trim(),
        ...stepup,
      };
      const response = await adminApi.post('/admin/super/oxsteed-credit/entitlements/bulk', payload, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-entitlement-bulk', payload) },
      });
      idempotencyKeysRef.current.clear('credit-entitlement-bulk', payload);
      setNotice(response.data?.replayed ? t('adminBulkAccessAlreadyApplied') : t('adminBulkAccessSaved', { count: response.data?.count || bulkAgreementIds.length }));
      setForm((current) => ({ ...current, agreementId: '', maxTransaction: '', dailyLimit: '', reason: '' }));
      setBulkAgreementIds([]);
      setBulkAgreementRecords([]);
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminBulkAccessFailed')));
    } finally {
      setSaving(false);
    }
  };

  return <>
    <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
  <section className="food-experience food-experience--admin credit-admin-workspace credit-admin-detail rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminCustomerAccessEyebrow')}</p>
        <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminCustomerAccessTitle')}</h2>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-fg-gray-muted">{t('adminCustomerAccessDescription')}</p>
      </div>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={downloadEntitlements} disabled={loading || saving || busy} className="inline-flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/9 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('downloadCsv')}</button><button type="button" onClick={load} disabled={loading || saving || busy} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminRefreshAccess')}</button></div>
    </div>

    {(error || notice) && <div role={error ? 'alert' : 'status'} aria-live="polite" className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-3 text-xs ${error ? 'border-line-red-500/65 bg-red-500/11 text-fg-red' : 'border-line-emerald-500/65 bg-emerald-500/11 text-fg-emerald'}`}><span>{error || notice}</span>{error && <button type="button" onClick={load} disabled={loading || saving || busy} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetry')}</button>}</div>}

    <form onSubmit={submit} className="mt-5 grid gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="lg:col-span-2"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCustomerUuid')}</span><input required value={form.customerId} onChange={(event) => setForm({ ...form, customerId: event.target.value })} list="oxsteed-credit-customers" placeholder={t('adminCustomerUuidPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><datalist id="oxsteed-credit-customers">{customerAccounts.map((account) => <option key={account.accountId} value={account.customerId}>{account.name || account.email || account.customerId}</option>)}</datalist></label>
      <label className="lg:col-span-2"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminPartnerAgreement')}</span><div className="mb-2 flex flex-wrap gap-2"><input value={agreementSearch} onChange={(event) => setAgreementSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') applyAgreementLookup(); }} placeholder={contactSearchLabel} className="min-w-[180px] flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" /><button type="button" onClick={applyAgreementLookup} disabled={loadingAgreementOptions || loading || saving || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{loadingAgreementOptions ? t('searching') : t('adminFindAgreements')}</button>{agreementLookupQuery && <button type="button" onClick={clearAgreementLookup} disabled={loadingAgreementOptions || loading || saving || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('clearFilters')}</button>}</div><select required value={form.agreementId} onChange={(event) => setForm({ ...form, agreementId: event.target.value })} disabled={loadingAgreementOptions} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="">{loadingAgreementOptions ? t('adminLoadingAgreements') : t('adminChooseAgreement')}</option>{selectableAgreements.map((agreement) => <option key={agreement.id} value={agreement.id}>{agreement.restaurantName || t('partnerRestaurant')} · v{agreement.version} · {localizeCreditStatus(agreement.status, t)} · {agreement.settlementCurrencyCode || 'USD'}</option>)}</select>{agreementOptionsError && <div role="alert" aria-live="polite" className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-fg-red"><span>{agreementOptionsError}</span><button type="button" onClick={() => loadAgreementOptions(agreementLookupQuery)} disabled={loadingAgreementOptions || loading || saving || busy} className="rounded-lg border border-line-red-400/65 px-2.5 py-1 font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryLookup')}</button></div>}<p className="mt-2 text-[11px] text-fg-gray">{agreementLookupQuery ? t('adminMatchingAgreements', { count: agreementLookupTotal }) : t('adminAgreementSearchHelp')}</p><div className="mt-3 rounded-xl border border-line-sky-500/55 bg-sky-500/9 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] font-semibold text-fg-sky-strong">{t('adminAuthorizeMultipleRestaurants')}</span><span className="text-[10px] text-fg-gray">{t('adminSelectedCount', { count: bulkAgreementIds.length })}</span></div><div className="mt-2 grid max-h-36 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">{selectableAgreements.map((agreement) => <label key={`bulk-${agreement.id}`} className="flex min-w-0 items-start gap-2 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60 px-2 py-2 text-[11px] text-gray-700 dark:text-gray-300"><input type="checkbox" checked={bulkAgreementIds.includes(String(agreement.id))} onChange={(event) => { const agreementId = String(agreement.id); setBulkAgreementIds((current) => event.target.checked ? [...new Set([...current, agreementId])] : current.filter((id) => id !== agreementId)); setBulkAgreementRecords((current) => event.target.checked ? [...current.filter((item) => String(item.id) !== agreementId), agreement] : current.filter((item) => String(item.id) !== agreementId)); }} disabled={loadingAgreementOptions || loading || saving || busy} className="mt-0.5 accent-sky-500" /><span className="truncate">{agreement.restaurantName || t('partnerRestaurant')} <span className="text-fg-gray">· v{agreement.version}</span></span></label>)}</div><button type="button" onClick={submitBulk} disabled={busy || saving || !bulkAgreementIds.length} className="mt-3 w-full rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky-strong hover:bg-sky-500/10 disabled:opacity-85">{t('adminAuthorizeSelected')}</button></div></label>
      <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminAccessState')}</span><select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">{ENTITLEMENT_STATUSES.map((status) => <option key={status} value={status}>{localizeCreditStatus(status, t)}</option>)}</select></label>
      <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminStarts')} ({t('adminOptional')})</span><input type="datetime-local" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
      <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminEnds')} ({t('adminOptional')})</span><input type="datetime-local" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
      <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminMaxTransactionAmount', { currency: limitCurrency })}</span><input inputMode="decimal" value={form.maxTransaction} onChange={(event) => setForm({ ...form, maxTransaction: event.target.value })} placeholder={t('adminOptional')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
      <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminDailyLimitAmount', { currency: limitCurrency })}</span><input inputMode="decimal" value={form.dailyLimit} onChange={(event) => setForm({ ...form, dailyLimit: event.target.value })} placeholder={t('adminOptional')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
      <label className="lg:col-span-3"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminRequiredReason')}</span><input required value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder={t('adminReasonPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
      <button disabled={busy || saving || !selectableAgreements.length} className="self-end rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85">{t('adminSaveCustomerAccess')}</button>
    </form>

    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminCurrentAssignments')}</h3><p className="mt-1 text-xs text-fg-gray">{total ? t('adminShowingAssignments', { from: offset + 1, to: Math.min(offset + entitlements.length, total), total }) : t('adminNoAssignmentsLoaded')}</p></div>
      <div className="flex flex-wrap items-center justify-end gap-2"><span onKeyDown={(event) => { if (event.key === 'Enter' && !event.defaultPrevented) { setAppliedSearch(search.trim()); setOffset(0); } }}><SuggestDropdown
            id="oxsteed-credit-entitlements-search"
            items={entitlementSuggestItems}
            value={search}
            onQueryChange={setSearch}
            onSelect={(item) => { const next = exactContactSearch?(item.customerId||item.title||''):(item.title||''); setSearch(next); setAppliedSearch(next.trim()); setOffset(0); }}
            recentsKey="oxsteed_admin_credit_entitlements_search_recents"
            placeholder={contactSearchLabel}
            ariaLabel={contactSearchLabel}
            className="sd-admin-dark"
          /></span><button type="button" onClick={() => { setAppliedSearch(search.trim()); setOffset(0); }} disabled={loading || saving} className="rounded-lg bg-solid-sky px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('search')}</button><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setOffset(0); }} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="all">{t('allStatuses')}</option>{ENTITLEMENT_STATUSES.map((status) => <option key={status} value={status}>{status === 'active' ? t('activeStatus') : status === 'suspended' ? t('suspendedStatus') : status === 'expired' ? t('expiredStatus') : t('rejectedStatus')}</option>)}</select><button type="button" onClick={() => setOffset((current) => Math.max(0, current - ENTITLEMENT_PAGE_SIZE))} disabled={loading || saving || offset === 0} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminPrevious')}</button><button type="button" onClick={() => setOffset((current) => current + ENTITLEMENT_PAGE_SIZE)} disabled={loading || saving || !hasMore} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminNext')}</button></div>
    </div>
    <div role="region" tabIndex={0} aria-label={t('adminCustomerAccessTitle')} className="admin-experience-table-wrap mt-3 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">
      <table className="admin-experience-table min-w-[1000px] w-full text-left text-xs"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminCustomer')}</th><th className="px-3 py-3 font-medium">{t('adminPartner')}</th><th className="px-3 py-3 font-medium">{t('adminPartnerAgreement')}</th><th className="px-3 py-3 font-medium">{t('adminAccessState')}</th><th className="px-3 py-3 font-medium">{t('adminLimits')}</th><th className="px-3 py-3 font-medium">{t('adminValidity')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{loading ? <tr><td colSpan="6" className="px-3 py-10 text-center text-fg-gray-muted">{t('loading')}</td></tr> : error ? <tr><td colSpan="6" role="alert" className="credit-admin-state">{error}</td></tr> : !visibleEntitlements.length ? <tr><td colSpan="6" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminNoAccessMatches')}</td></tr> : visibleEntitlements.map((entitlement) => <tr key={entitlement.id}><td className="px-3 py-3"><strong className="text-gray-900 dark:text-white">{entitlement.customerName || t('notProvided')}</strong><p className="mt-1 text-fg-gray-muted">{entitlement.customerEmail || t('notProvided')}</p><p className="mt-1 font-mono text-[10px] text-gray-700">{entitlement.customerId}</p></td><td className="px-3 py-3 text-gray-900 dark:text-white">{partnerDisplayName(entitlement, t)}<p className="mt-1 text-fg-gray">{entitlement.currencyCode || '—'}</p></td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">v{entitlement.agreementVersion || '?'}<p className="mt-1 text-fg-gray">{localizeCreditStatus(entitlement.agreementStatus, t)}</p></td><td className="px-3 py-3"><Badge status={entitlement.status} /></td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">{entitlement.maxTransactionCents ? `${t('adminMaxAmount', { amount: money(entitlement.maxTransactionCents, entitlement.currencyCode, currencyMetadata) })}` : t('adminAgreementCap')}{entitlement.dailyLimitCents ? <p className="mt-1 text-fg-gray">{t('adminDailyAmount', { amount: money(entitlement.dailyLimitCents, entitlement.currencyCode, currencyMetadata) })}</p> : null}</td><td className="px-3 py-3 text-fg-gray-muted">{dateTime(entitlement.startsAt, t)}<br />{t('adminTo')} {dateTime(entitlement.endsAt, t)}</td></tr>)}</tbody></table>
    </div>
  </section>
  </>;
}
