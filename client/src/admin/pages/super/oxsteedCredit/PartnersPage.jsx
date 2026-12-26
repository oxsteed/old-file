import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import { localizeCreditOrderTypes, localizeCreditStatus, partnerDisplayName } from '../../../../lib/creditStatus';
import { useHasGrant } from '../../../lib/GrantGuard';
import { useAuth } from '../../../../hooks/useAuth';
import { SuggestDropdown } from '../../../../components/SuggestDropdown';
import '../../../lib/suggestDropdownAdmin.css';
import { parseOptionalCreditMajorAmount } from '../../../../lib/creditCurrency';
import {
  AdminActionDialog,
  Badge,
  CreditSubNav,
  CUSTOMER_ACCOUNT_PAGE_SIZE,
  DEFAULT_CURRENCY_OPTIONS,
  PARTNER_DIRECTORY_PAGE_SIZE,
  Section,
  buildGeography,
  dateTime,
  geographyLabel,
  money,
  splitList,
  useCreditDialog,
  useCreditPageState,
  requestStepupChallengeCode,
} from './shared';
import OxsteedCreditPartnerLedger from '../OxsteedCreditPartnerLedger';
import OxsteedCreditEntitlements from '../OxsteedCreditEntitlements';

const participantLabels = {
  business: 'adminParticipantTypeBusiness', helper: 'adminParticipantTypeHelper', restaurant: 'adminParticipantTypeRestaurant',
  subscription_merchant: 'adminParticipantTypeSubscriptionMerchant', qr_merchant: 'adminParticipantTypeQrMerchant',
  delivery_merchant: 'adminParticipantTypeDeliveryMerchant', consulting_seller: 'adminParticipantTypeConsultingSeller',
  invoice_seller: 'adminParticipantTypeInvoiceSeller', product_seller: 'adminParticipantTypeProductSeller',
  rental_seller: 'adminParticipantTypeRentalSeller', logistics: 'adminParticipantTypeLogistics',
};
const businessParticipant = type => ['business','delivery_merchant','logistics'].includes(type);
const validParticipantSubject = form => businessParticipant(form.participantType)
  ? /^[1-9]\d*$/.test(form.businessId.trim()) && Number.isSafeInteger(Number(form.businessId))
  : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(form.subjectUserId.trim());
export default function OxsteedCreditPartnersPage() {
  const { user } = useAuth();
  return <PartnerWorkspace key={`${user?.id || ''}:${user?.role || ''}`} />;
}
function PartnerWorkspace() {
  const grant = useHasGrant('manage_financials');
  const canWrite = grant.allowed && !grant.loading;
  const canWriteRef = useRef(canWrite); canWriteRef.current = canWrite;
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [overview, setOverview] = useState(null);
  const [partners, setPartners] = useState([]);
  const [partnerDirectory, setPartnerDirectory] = useState([]);

  // Typeahead suggestions from the latest loaded partner rows.
  const partnerDirectorySuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const partner of partnerDirectory) {
      if (partner.partnerId == null || seen.has(partner.partnerId)) continue;
      seen.add(partner.partnerId);
      const title = partnerDisplayName(partner, t);
      items.push({ id: partner.partnerId, title, meta: partner.settlementCurrencyCode || String(partner.restaurantId || '') || undefined });
    }
    return items;
  }, [partnerDirectory]);
  const [partnerDirectorySearch, setPartnerDirectorySearch] = useState('');
  const [partnerDirectoryStatus, setPartnerDirectoryStatus] = useState('all');
  const [partnerDirectoryQuery, setPartnerDirectoryQuery] = useState({ search: '', status: '', offset: 0 });
  const [partnerDirectoryPagination, setPartnerDirectoryPagination] = useState({ limit: PARTNER_DIRECTORY_PAGE_SIZE, offset: 0, total: 0, hasMore: false, nextOffset: null });
  const [loadingMorePartnerDirectory, setLoadingMorePartnerDirectory] = useState(false);
  const [partnerOptions, setPartnerOptions] = useState([]);
  const [partnerPickerSearch, setPartnerPickerSearch] = useState('');
  const [partnerPickerQuery, setPartnerPickerQuery] = useState('');
  const [partnerPickerTotal, setPartnerPickerTotal] = useState(0);
  const [loadingPartnerOptions, setLoadingPartnerOptions] = useState(false);
  const [partnerOptionsError, setPartnerOptionsError] = useState('');
  const partnerLookupRequestRef = useRef(0);
  const [partnerForm, setPartnerForm] = useState({ restaurantId: '', settlementCurrencyCode: 'USD', notes: '', reason: '' });
  const [agreementForm, setAgreementForm] = useState({ partnerId: '', startsAt: new Date().toISOString().slice(0, 16), endsAt: '', customerTerms: '', allowedOrderTypes: 'pickup, delivery, dine_in', allowedCategories: '', allowedMenuItemIds: '', allowedSurfaces: '', coverageCities: '', coverageStates: '', coveragePostalCodes: '', coverageCountries: '', maxTransaction: '', dailyLimit: '', lifetimeLimit: '', requiresCustomerEntitlement: false, reason: '' });
  const [agreements, setAgreements] = useState([]);
  const [customerAccounts, setCustomerAccounts] = useState([]);
  // Credit Everywhere Phase 1: participant registry (non-restaurant
  // businesses/helpers). Shares the pending queue with partner enrollment.
  const [participants, setParticipants] = useState([]);
  const [participantTypeFilter, setParticipantTypeFilter] = useState('all');
  const [participantStatusFilter, setParticipantStatusFilter] = useState('all');
  const [participantError, setParticipantError] = useState('');
  const [participantPagination, setParticipantPagination] = useState({ limit: 200, offset: 0, total: 0, hasMore: false, nextOffset: null });
  const [loadingMoreParticipants, setLoadingMoreParticipants] = useState(false);
  const [participantLoading, setParticipantLoading] = useState(true);
  const participantScopeReady = useRef(false);
  const participantRequestRef = useRef(0);
  const [enrollForm, setEnrollForm] = useState({ participantType: 'business', businessId: '', subjectUserId: '', notes: '', allowedSurfaces: '' });
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const currencyOptions = overview?.supportedCurrencies?.length ? overview.supportedCurrencies : DEFAULT_CURRENCY_OPTIONS;

  // Slice D (RC-23): the participant fetch runs on its own, so a failure
  // is a real error state (never an empty list) and never blocks the other
  // sections. Filters run server-side and the list pages past 200.
  const loadParticipants = useCallback(async ({ type, status, offset = 0, append = false } = {}) => {
    const requestId = ++participantRequestRef.current;
    participantScopeReady.current = false;
    setParticipantLoading(true);
    setParticipantError('');
    if (append) setLoadingMoreParticipants(true);
    else { setParticipants([]); setParticipantPagination({ limit:200, offset:0, total:null, hasMore:false, nextOffset:null }); }
    try {
      const effectiveType = type === undefined ? (participantTypeFilter === 'all' ? '' : participantTypeFilter) : type;
      const effectiveStatus = status === undefined ? (participantStatusFilter === 'all' ? '' : participantStatusFilter) : status;
      const response = await adminApi.get('/admin/super/oxsteed-credit/participants', {
        params: {
          limit: 200,
          offset,
          ...(effectiveType ? { type: effectiveType } : {}),
          ...(effectiveStatus ? { status: effectiveStatus } : {}),
        },
      });
      if (requestId !== participantRequestRef.current) return;
      if (!Array.isArray(response.data?.participants)) throw Error(t('adminParticipantsLoadFailed'));
      const loaded = response.data.participants;
      participantScopeReady.current = true;
      setParticipants((current) => (append ? [...current, ...loaded] : loaded));
      setParticipantPagination(response.data?.pagination || { limit: 200, offset, total: loaded.length, hasMore: false, nextOffset: null });
    } catch (err) {
      if (requestId !== participantRequestRef.current) return;
      setParticipantError(safeCreditErrorMessage(err, t('adminParticipantsLoadFailed')));
    } finally {
      if (requestId === participantRequestRef.current) { setLoadingMoreParticipants(false); setParticipantLoading(false); }
    }
  }, [participantTypeFilter, participantStatusFilter, t]);

  const load = useCallback(async ({ quiet = false, appendPartnerDirectory = false, partnerDirectoryOffset = 0 } = {}) => {
    const requestId = ++loadRequestRef.current;
    if (!quiet && !appendPartnerDirectory) setLoading(true);
    if (appendPartnerDirectory) setLoadingMorePartnerDirectory(true);
    setError('');
    // Participants load independently (see loadParticipants): a failure
    // there must not fail the whole dashboard.
    loadParticipants();
    try {
      const directoryQuery = partnerDirectoryQuery;
      const partnerDirectoryParams = { limit: PARTNER_DIRECTORY_PAGE_SIZE, offset: appendPartnerDirectory ? partnerDirectoryOffset : 0 };
      if (directoryQuery.search) partnerDirectoryParams.search = directoryQuery.search;
      if (directoryQuery.status) partnerDirectoryParams.status = directoryQuery.status;
      const [overviewResponse, partnersResponse, partnerDirectoryResponse, agreementsResponse, accountResponse] = await Promise.all([
        adminApi.get('/admin/super/oxsteed-credit/overview'),
        adminApi.get('/admin/super/oxsteed-credit/partners'),
        adminApi.get('/admin/super/oxsteed-credit/partners/directory', { params: partnerDirectoryParams }),
        adminApi.get('/admin/super/oxsteed-credit/agreements'),
        adminApi.get('/admin/super/oxsteed-credit/accounts', { params: { limit: CUSTOMER_ACCOUNT_PAGE_SIZE, offset: 0 } }),
      ]);
      if (requestId !== loadRequestRef.current) return;
      setOverview(overviewResponse.data || null);
      setPartners(partnersResponse.data?.partners || []);
      const loadedPartnerDirectory = partnerDirectoryResponse.data?.partners || [];
      if (appendPartnerDirectory) setPartnerDirectory((current) => [...current, ...loadedPartnerDirectory]);
      else setPartnerDirectory(loadedPartnerDirectory);
      setPartnerDirectoryPagination(partnerDirectoryResponse.data?.pagination || { limit: partnerDirectoryParams.limit, offset: partnerDirectoryParams.offset, total: loadedPartnerDirectory.length, hasMore: false, nextOffset: null });
      setAgreements(agreementsResponse.data?.agreements || []);
      setCustomerAccounts(accountResponse.data?.accounts || []);
    } catch (err) {
      if (requestId === loadRequestRef.current) setError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        if (appendPartnerDirectory) setLoadingMorePartnerDirectory(false);
      }
    }
  }, [partnerDirectoryQuery, t, loadParticipants]);

  useEffect(() => { load(); }, [load]);

  const loadPartnerOptions = useCallback(async (search) => {
    const requestId = ++partnerLookupRequestRef.current;
    setLoadingPartnerOptions(true);
    setPartnerOptionsError('');
    try {
      const query = String(search || '').trim();
      const response = await adminApi.get('/admin/super/oxsteed-credit/partners/directory', {
        params: { limit: 250, offset: 0, ...(query ? { search: query } : {}) },
      });
      if (requestId !== partnerLookupRequestRef.current) return;
      const loadedOptions = response.data?.partners || [];
      setPartnerOptions(loadedOptions);
      setPartnerPickerTotal(Number(response.data?.pagination?.total ?? loadedOptions.length));
    } catch (err) {
      if (requestId === partnerLookupRequestRef.current) {
        setPartnerOptionsError(safeCreditErrorMessage(err, t('adminPartnerLookupFailed')));
      }
    } finally {
      if (requestId === partnerLookupRequestRef.current) setLoadingPartnerOptions(false);
    }
  }, []);
  const applyPartnerPickerSearch = () => {
    const query = partnerPickerSearch.trim();
    setPartnerPickerQuery(query);
    loadPartnerOptions(query);
  };
  const clearPartnerPickerSearch = () => {
    partnerLookupRequestRef.current += 1;
    setPartnerPickerSearch('');
    setPartnerPickerQuery('');
    setPartnerOptions([]);
    setPartnerPickerTotal(0);
    setPartnerOptionsError('');
  };

  const selectablePartners = useMemo(() => {
    const activeOptions = partnerPickerQuery ? partnerOptions : partners;
    const selectedIds = [agreementForm.partnerId].filter(Boolean).map(String);
    const selectedPartners = [...partners, ...partnerOptions].filter((partner) => selectedIds.includes(String(partner.partnerId)));
    return Array.from(new Map([...activeOptions, ...selectedPartners].map((partner) => [String(partner.partnerId), partner])).values());
  }, [agreementForm.partnerId, partnerOptions, partnerPickerQuery, partners]);

  const selectedPartner = useMemo(() => selectablePartners.find((partner) => String(partner.partnerId) === String(agreementForm.partnerId)), [agreementForm.partnerId, selectablePartners]);
  const registerPartner = async (event) => {
    event.preventDefault();
    setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post('/admin/super/oxsteed-credit/partners', { restaurantId: partnerForm.restaurantId, settlementCurrencyCode: partnerForm.settlementCurrencyCode, notes: partnerForm.notes || undefined, reason: partnerForm.reason });
      setNotice(t('adminPartnerEnrollmentCreated'));
      setPartnerForm({ restaurantId: '', settlementCurrencyCode: 'USD', notes: '', reason: '' });
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminPartnerEnrollmentFailed')));
    } finally { setBusy(false); }
  };
  const createAgreement = async (event) => {
    event.preventDefault();
    if (!agreementForm.partnerId) return setError(t('adminChooseCreditPartnerError'));
    const agreementCurrency = selectedPartner?.settlementCurrencyCode || 'USD';
    const maxTransaction = parseOptionalCreditMajorAmount(agreementForm.maxTransaction, agreementCurrency, overview?.currencyMetadata);
    const dailyLimit = parseOptionalCreditMajorAmount(agreementForm.dailyLimit, agreementCurrency, overview?.currencyMetadata);
    const lifetimeLimit = parseOptionalCreditMajorAmount(agreementForm.lifetimeLimit, agreementCurrency, overview?.currencyMetadata);
    if (!maxTransaction.valid || !dailyLimit.valid || !lifetimeLimit.valid) {
      return setError(t('adminInvalidLimitAmount', { currency: agreementCurrency }));
    }
    setBusy(true); setNotice(''); setError('');
    // ADM-082: agreements set partner spending terms; require a fresh
    // step-up challenge.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'credit_agreement_create',
      description: t('creditStepupConfirmDescription'),
    });
    if (!stepup) { setBusy(false); return; }
    const payload = {
      startsAt: new Date(agreementForm.startsAt).toISOString(),
      endsAt: agreementForm.endsAt ? new Date(agreementForm.endsAt).toISOString() : undefined,
      customerTerms: agreementForm.customerTerms || undefined,
      allowedOrderTypes: splitList(agreementForm.allowedOrderTypes),
      allowedCategories: splitList(agreementForm.allowedCategories),
      allowedMenuItemIds: splitList(agreementForm.allowedMenuItemIds),
      allowedSurfaces: splitList(agreementForm.allowedSurfaces),
      geography: buildGeography(agreementForm),
      maxTransactionCents: maxTransaction.value,
      dailyCustomerLimitCents: dailyLimit.value,
      lifetimeCustomerLimitCents: lifetimeLimit.value,
      requiresCustomerEntitlement: agreementForm.requiresCustomerEntitlement,
      reason: agreementForm.reason,
      ...stepup,
    };
    const keyPayload = { partnerId: agreementForm.partnerId, ...payload };
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/partners/${agreementForm.partnerId}/agreements`, payload, { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-agreement', keyPayload) } });
      idempotencyKeysRef.current.clear('credit-agreement', keyPayload);
      setNotice(t('adminAgreementCreated', { partner: partnerDisplayName(selectedPartner, t, 'adminSelectedPartner') }));
      setAgreementForm((current) => ({ ...current, customerTerms: '', allowedCategories: '', allowedMenuItemIds: '', allowedSurfaces: '', coverageCities: '', coverageStates: '', coveragePostalCodes: '', coverageCountries: '', maxTransaction: '', dailyLimit: '', lifetimeLimit: '', reason: '' }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminAgreementCreationFailed')));
    } finally { setBusy(false); }
  };
  const transitionPartner = async (partner, status) => {
    const reason = await requestDialog({ kind: 'text', title: t('adminPartnerTransitionTitle', { partner: partnerDisplayName(partner, t, 'adminThisPartner'), status: localizeCreditStatus(status, t) }), description: t('adminPartnerTransitionDescription'), label: t('adminRequiredAuditReason'), defaultValue: t('adminPartnerTransitionDefault') });
    if (!reason?.trim()) {
      setError(t('adminPartnerTransitionReasonRequired'));
      return;
    }
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post(`/admin/super/oxsteed-credit/partners/${partner.partnerId}/transition`, { status, expectedStatus: partner.status, reason: reason.trim() });
      // G13-B5 (D-763): a suspension/termination moves the partner's
      // participants too — say how many, so the admin does not assume the
      // partner row was the whole change.
      const changed = response?.data?.participantsChanged || [];
      if (changed.length > 0) {
        setNotice(t('adminPartnerStatusChangedWithParticipants', { partner: partnerDisplayName(partner, t, 'adminPartner'), status: localizeCreditStatus(status, t), count: changed.length, participantStatus: localizeCreditStatus(changed[0].status, t) }));
      } else {
        setNotice(t('adminPartnerStatusChanged', { partner: partnerDisplayName(partner, t, 'adminPartner'), status: localizeCreditStatus(status, t) }));
      }
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminPartnerStatusChangeFailed')));
    } finally { setBusy(false); }
  };
  // Credit Everywhere Phase 1 (LOCKED): activation is dual-control. This
  // queues a pending action; a DIFFERENT admin must approve it (with a
  // fresh step-up) before the partner goes active. The Didit gate runs at
  // approval time.
  const requestPartnerActivation = async (partner) => {
    const reason = await requestDialog({ kind: 'text', title: t('adminPartnerActivationRequestTitle', { partner: partnerDisplayName(partner, t, 'adminThisPartner') }), description: t('adminPartnerActivationRequestDescription'), label: t('adminRequiredAuditReason'), defaultValue: t('adminPartnerTransitionDefault') });
    if (!reason?.trim()) {
      setError(t('adminPartnerTransitionReasonRequired'));
      return;
    }
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post(
        `/admin/super/oxsteed-credit/partners/${partner.partnerId}/activation`,
        { expectedStatus: partner.status, reason: reason.trim() },
        { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-partner-activation', { partnerId: partner.partnerId, reason: reason.trim() }) } }
      );
      idempotencyKeysRef.current.clear('credit-partner-activation', { partnerId: partner.partnerId, reason: reason.trim() });
      setNotice(t('adminPartnerActivationQueued', { partner: partnerDisplayName(partner, t, 'adminPartner') }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminPartnerStatusChangeFailed')));
    } finally { setBusy(false); }
  };
  // Credit Everywhere Phase 1: participant queue actions.
  const enrollParticipant = async (event) => {
    event.preventDefault();
    if (!canWriteRef.current || busy || !validParticipantSubject(enrollForm)) return;
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/participants', {
        participantType: enrollForm.participantType,
        businessId: businessParticipant(enrollForm.participantType) ? enrollForm.businessId.trim() : undefined,
        subjectUserId: businessParticipant(enrollForm.participantType) ? undefined : enrollForm.subjectUserId.trim(),
        notes: enrollForm.notes || undefined,
        allowedSurfaces: splitList(enrollForm.allowedSurfaces),
      });
      const currentStatus = response.data?.participant?.status;
      setNotice(currentStatus === 'pending' ? t('adminParticipantEnrolled') : t('adminParticipantCurrentStatus', { status: currentStatus ? localizeCreditStatus(currentStatus, t) : t('adminUnknown') }));
      setEnrollForm({ participantType: 'business', businessId: '', subjectUserId: '', notes: '', allowedSurfaces: '' });
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminParticipantEnrollFailed')));
    } finally { setBusy(false); }
  };
  const requestParticipantActivation = async (participant) => {
    if (!canWriteRef.current || !participantScopeReady.current || busy || !['pending','suspended'].includes(participant.status)) return;
    const generation = participantRequestRef.current;
    const reason = await requestDialog({ kind: 'text', title: t('adminParticipantActivationTitle', { type: t(participantLabels[participant.participantType] || 'adminUnknown') }), description: t('adminParticipantActivationDescription'), label: t('adminRequiredAuditReason'), defaultValue: t('adminPartnerTransitionDefault') });
    if (!reason?.trim()) {
      setError(t('adminPartnerTransitionReasonRequired'));
      return;
    }
    if (!canWriteRef.current || !participantScopeReady.current || generation !== participantRequestRef.current) return;
    setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post(
        `/admin/super/oxsteed-credit/participants/${participant.participantId}/activation`,
        { reason: reason.trim() },
        { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-participant-activation', { participantId: participant.participantId, reason: reason.trim() }) } }
      );
      idempotencyKeysRef.current.clear('credit-participant-activation', { participantId: participant.participantId, reason: reason.trim() });
      setNotice(t('adminParticipantActivationQueued'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminPartnerStatusChangeFailed')));
    } finally { setBusy(false); }
  };
  const transitionAgreement = async (agreement, status) => {
    const reason = await requestDialog({ kind: 'text', title: t('adminAgreementTransitionTitle', { version: agreement.version, status: localizeCreditStatus(status, t) }), description: t('adminAgreementTransitionDescription'), label: t('adminRequiredAuditReason'), defaultValue: t('adminAgreementTransitionDefault') });
    if (!reason?.trim()) {
      setError(t('adminAgreementTransitionReasonRequired'));
      return;
    }
    setBusy(true); setNotice(''); setError('');
    try {
      // ADM-082: activating/suspending an agreement changes partner spending
      // terms; require a fresh step-up challenge.
      const stepup = await requestStepupChallengeCode({
        requestDialog, setNotice, setError, t,
        actionType: 'credit_agreement_transition',
        description: t('creditStepupConfirmDescription'),
      });
      if (!stepup) return;
      await adminApi.post(`/admin/super/oxsteed-credit/agreements/${agreement.id}/transition`, { status, expectedStatus: agreement.status, reason: reason.trim(), ...stepup });
      setNotice(t('adminAgreementStatusChanged', { version: agreement.version, status: localizeCreditStatus(status, t) }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminAgreementStatusChangeFailed')));
    } finally { setBusy(false); }
  };
  const applyPartnerDirectoryFilters = () => {
    setPartnerDirectoryQuery({
      search: partnerDirectorySearch.trim(),
      status: partnerDirectoryStatus === 'all' ? '' : partnerDirectoryStatus,
      offset: 0,
    });
  };
  const clearPartnerDirectoryFilters = () => {
    setPartnerDirectorySearch('');
    setPartnerDirectoryStatus('all');
    setPartnerDirectoryQuery({ search: '', status: '', offset: 0 });
  };
  const downloadPartnerDirectory = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/partners.csv', { params: {}, responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-partners-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminPartnerCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminPartnerCsvFailed')));
    } finally { setBusy(false); }
  };
  const downloadAgreementHistory = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/agreements.csv', { params: {}, responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-agreements-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminAgreementCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminAgreementCsvFailed')));
    } finally { setBusy(false); }
  };
  return (
    <>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
      <main className="food-experience food-experience--admin credit-admin-workspace mx-auto w-full max-w-[1500px] space-y-6 pb-10">
              <header className="credit-admin-header rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="admin-experience-heading mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{t('adminPartnerNetwork')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminPartnerNetworkDescription')}</p>
          </div>
          <button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      <CreditSubNav />
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="col-span-full rounded-2xl border border-line-sky-500/55 bg-sky-500/9 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-sky">{t('adminPartnerLookup')}</p>
              <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminFindEnrolledRestaurant')}</h2>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-fg-gray-muted">{t('adminPartnerLookupDescription')}</p>
            </div>
            <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-950/60 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-gray-muted">{partnerPickerQuery ? t('adminPartnerPickerMatches', { count: partnerPickerTotal }) : t('adminPartnerPickerLoaded', { count: partners.length })}</span>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="min-w-[220px] flex-1">
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminSearchRestaurantOrId')}</span>
              <input value={partnerPickerSearch} onChange={(event) => setPartnerPickerSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') applyPartnerPickerSearch(); }} placeholder={t('adminPartnerPickerPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-sky-400" />
            </label>
            <button type="button" onClick={applyPartnerPickerSearch} disabled={loadingPartnerOptions || loading || busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-sky px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{loadingPartnerOptions ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {t('adminFindPartners')}</button>
            {partnerPickerQuery && <button type="button" onClick={clearPartnerPickerSearch} disabled={loadingPartnerOptions || loading || busy} className="rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminClearLookup')}</button>}
          </div>
          {partnerOptionsError && <div role="alert" aria-live="polite" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-red-500/65 bg-red-500/11 px-3 py-3 text-xs font-semibold text-fg-red"><span>{partnerOptionsError}</span><button type="button" onClick={() => loadPartnerOptions(partnerPickerQuery)} disabled={loadingPartnerOptions || loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryLookup')}</button></div>}
          <p className="mt-3 text-[11px] text-fg-gray">{partnerPickerQuery ? t('adminPartnerPickerQuerySummary', { count: partnerOptions.length }) : t('adminPartnerPickerSummary')}</p>
        </div>
      <Section eyebrow="Partner enrollment" title="Add a restaurant partner" detail="Enrollment starts as Pending. Activate only after confirming commercial terms, settlement, and customer eligibility."><form onSubmit={registerPartner} className="mt-5 grid gap-3 sm:grid-cols-3"><label className="sm:col-span-1"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminRestaurantId')}</span><input required value={partnerForm.restaurantId} onChange={(event) => setPartnerForm({ ...partnerForm, restaurantId: event.target.value })} placeholder={t('adminRestaurantIdPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label><label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminSettlementCurrency')}</span><select required value={partnerForm.settlementCurrencyCode} onChange={(event) => setPartnerForm({ ...partnerForm, settlementCurrencyCode: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="">{t('adminSelectCurrency')}</option>{currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label><label className="sm:col-span-3"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminInternalNotes')}</span><textarea value={partnerForm.notes} onChange={(event) => setPartnerForm({ ...partnerForm, notes: event.target.value })} rows={2} placeholder={t('adminSettlementPartnershipNotes')} className="w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label><label className="sm:col-span-3"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminEnrollmentReason')}</span><input required maxLength={1000} value={partnerForm.reason} onChange={(event) => setPartnerForm({ ...partnerForm, reason: event.target.value })} placeholder={t('adminEnrollmentReasonPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label><button disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"><Plus className="h-4 w-4" /> {t('adminEnrollPartner')}</button></form></Section>
      <Section eyebrow={t('adminParticipantsEyebrow')} title={t('adminParticipantsTitle')} detail={t('adminParticipantsDescription')} action={<div className="flex flex-wrap items-center gap-2"><select aria-label={t('adminParticipantTypeFilter')} value={participantTypeFilter} onChange={(event) => { const next = event.target.value; participantScopeReady.current = false; setParticipantLoading(true); setParticipants([]); setParticipantTypeFilter(next); }} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="all">{t('adminAllTypes')}</option>{Object.entries(participantLabels).map(([type,label]) => <option key={type} value={type}>{t(label)}</option>)}</select><select aria-label={t('adminParticipantStatusFilter')} value={participantStatusFilter} onChange={(event) => { const next = event.target.value; participantScopeReady.current = false; setParticipantLoading(true); setParticipants([]); setParticipantStatusFilter(next); }} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="all">{t('adminAllStatuses')}</option><option value="pending">{t('statusPending')}</option><option value="active">{t('statusActive')}</option><option value="suspended">{t('statusSuspended')}</option><option value="revoked">{t('statusRevoked')}</option></select></div>}>
        {canWrite && <form onSubmit={enrollParticipant} className="mt-5 grid gap-3 sm:grid-cols-3">
          <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminParticipantType')}</span><select value={enrollForm.participantType} onChange={(event) => setEnrollForm({ ...enrollForm, participantType: event.target.value, businessId:'', subjectUserId:'' })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">{Object.entries(participantLabels).filter(([type])=>type!=='restaurant').map(([type,label]) => <option key={type} value={type}>{t(label)}</option>)}</select></label>
          {businessParticipant(enrollForm.participantType) ? <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminBusinessIdRequired')}</span><input required value={enrollForm.businessId} onChange={(event) => setEnrollForm({ ...enrollForm, businessId: event.target.value })} placeholder={t('adminBusinessIdPlaceholder')} inputMode="numeric" className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
          : <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminSubjectUserIdRequired')}</span><input required value={enrollForm.subjectUserId} onChange={(event) => setEnrollForm({ ...enrollForm, subjectUserId: event.target.value })} placeholder={t('adminSubjectUserIdPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
          }<label className="sm:col-span-2"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminAllowedSurfaces')}</span><input value={enrollForm.allowedSurfaces} onChange={(event) => setEnrollForm({ ...enrollForm, allowedSurfaces: event.target.value })} placeholder={t('adminAllowedSurfacesPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
          <label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminInternalNotes')}</span><input value={enrollForm.notes} onChange={(event) => setEnrollForm({ ...enrollForm, notes: event.target.value })} placeholder={t('adminSettlementPartnershipNotes')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></label>
          <button disabled={busy || !validParticipantSubject(enrollForm)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85 sm:col-span-3"><Plus className="h-4 w-4" /> {t('adminEnrollParticipant')}</button>
        </form>}
        {participantError && <div role="alert" aria-live="assertive" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{participantError}</span><button type="button" onClick={() => loadParticipants({ offset: 0 })} disabled={loadingMoreParticipants} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
        <div role="region" tabIndex={0} aria-label={t('adminPartnerNetwork')} className="admin-experience-table-wrap mt-5 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">
          {participantLoading ? <p className="credit-admin-state" role="status">{t('adminLoading')}</p> : !participants.length && !participantError ? <div className="py-10 text-center text-sm text-fg-gray-muted">{t('adminNoParticipants')}</div> : participants.length ? <table className="admin-experience-table min-w-[900px] w-full text-left text-xs"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminParticipant')}</th><th className="px-3 py-3 font-medium">{t('adminType')}</th><th className="px-3 py-3 font-medium">{t('adminDiditStatus')}</th><th className="px-3 py-3 font-medium">{t('adminSurfaces')}</th><th className="px-3 py-3 font-medium">{t('adminPartner')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{participants.map((participant) => <tr key={participant.participantId}><td className="px-3 py-3"><strong className="text-gray-900 dark:text-white">{participant.businessName || t('adminParticipantFallback', { id: participant.participantId })}</strong>{participant.notes ? <p className="mt-1 text-fg-gray">{participant.notes}</p> : null}</td><td className="px-3 py-3 text-gray-700 dark:text-gray-300">{participantLabels[participant.participantType] ? t(participantLabels[participant.participantType]) : participant.participantType}</td><td className="px-3 py-3">{participant.diditVerified ? <span className="font-semibold text-fg-emerald">{t('adminDiditVerified')}</span> : <span className="font-semibold text-fg-amber">{t('adminDiditPending', { status: participant.ownerDiditStatus || t('statusPending') })}</span>}</td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">{participant.allowedSurfaces?.length ? participant.allowedSurfaces.join(', ') : t('adminNoSurfacesSet')}</td><td className="px-3 py-3"><Badge status={participant.status} /></td><td className="px-3 py-3"><div className="flex flex-wrap gap-2">{canWrite && participant.status === 'pending' && <button disabled={busy || participantLoading || !!participantError} onClick={() => requestParticipantActivation(participant)} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminRequestActivation')}</button>}{canWrite && participant.status === 'suspended' && <button disabled={busy || participantLoading || !!participantError} onClick={() => requestParticipantActivation(participant)} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminReactivate')}</button>}</div></td></tr>)}</tbody></table> : null}
        </div>
        {!participantLoading && !participantError && participants.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-fg-gray-muted">{t('adminParticipantsShown', { shown: participants.length, total: participantPagination.total })}</p>{participantPagination.hasMore && <button type="button" onClick={() => loadParticipants({ offset: participantPagination.nextOffset, append: true })} disabled={loadingMoreParticipants} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-2.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{loadingMoreParticipants ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {t('adminParticipantsLoadMore')}</button>}</div>}
      </Section>
      <Section eyebrow="Agreement builder" title="Create a spending agreement" detail="Draft the restaurant's rules first. It must be approved and activated before customer checkout can use it.">
        <form onSubmit={createAgreement} className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminPartner')}</span>
            <select required value={agreementForm.partnerId} onChange={(event) => setAgreementForm({ ...agreementForm, partnerId: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
              <option value="">{t('adminSelectPartner')}</option>
              {selectablePartners.filter((partner) => partner.status !== 'terminated').map((partner) => <option key={partner.partnerId} value={partner.partnerId}>{partnerDisplayName(partner, t, 'adminRestaurantFallback')} · {localizeCreditStatus(partner.status, t)}</option>)}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminStarts')}</span>
            <input required type="datetime-local" value={agreementForm.startsAt} onChange={(event) => setAgreementForm({ ...agreementForm, startsAt: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminEndsOptional')}</span>
            <input type="datetime-local" value={agreementForm.endsAt} onChange={(event) => setAgreementForm({ ...agreementForm, endsAt: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminOrderTypes')}</span>
            <input value={agreementForm.allowedOrderTypes} onChange={(event) => setAgreementForm({ ...agreementForm, allowedOrderTypes: event.target.value })} placeholder={t('adminOrderTypesPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCategoriesOptional')}</span>
            <input value={agreementForm.allowedCategories} onChange={(event) => setAgreementForm({ ...agreementForm, allowedCategories: event.target.value })} placeholder={t('adminLeaveBlankForAll')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
          </label>
          <fieldset className="sm:col-span-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-3">
            <legend className="px-1 text-xs font-semibold text-fg-gray dark:text-gray-400">{t('adminOptionalMenuRestrictions')}</legend>
            <p className="mb-3 text-xs leading-5 text-fg-gray">{t('adminMenuRestrictionDescription')}</p>
            <label>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminAllowedMenuItemIds')}</span>
              <input value={agreementForm.allowedMenuItemIds} onChange={(event) => setAgreementForm({ ...agreementForm, allowedMenuItemIds: event.target.value })} placeholder={t('adminAllowedMenuItemIdsPlaceholder')} inputMode="numeric" className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
            </label>
          </fieldset>
          <label className="sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminAllowedSurfaces')}</span>
            <input value={agreementForm.allowedSurfaces} onChange={(event) => setAgreementForm({ ...agreementForm, allowedSurfaces: event.target.value })} placeholder={t('adminAllowedSurfacesPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
            <span className="mt-1 block text-xs text-fg-gray">{t('adminAllowedSurfacesDescription')}</span>
          </label>
          <fieldset className="sm:col-span-2 rounded-xl border border-line-sky-500/55 bg-sky-500/9 p-3">
            <legend className="px-1 text-xs font-semibold text-fg-sky">{t('adminGeographicCoverage')}</legend>
            <p className="mb-3 text-xs leading-5 text-fg-gray-muted">{t('adminGeographicCoverageDescription')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCities')}</span>
                <input value={agreementForm.coverageCities} onChange={(event) => setAgreementForm({ ...agreementForm, coverageCities: event.target.value })} placeholder={t('adminCoverageCitiesPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
              </label>
              <label>
                <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminStatesRegions')}</span>
                <input value={agreementForm.coverageStates} onChange={(event) => setAgreementForm({ ...agreementForm, coverageStates: event.target.value })} placeholder={t('adminCoverageStatesPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
              </label>
              <label>
                <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminPostalCodes')}</span>
                <input value={agreementForm.coveragePostalCodes} onChange={(event) => setAgreementForm({ ...agreementForm, coveragePostalCodes: event.target.value })} placeholder={t('adminCoveragePostalCodesPlaceholder')} inputMode="numeric" className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
              </label>
              <label>
                <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCountries')}</span>
                <input value={agreementForm.coverageCountries} onChange={(event) => setAgreementForm({ ...agreementForm, coverageCountries: event.target.value })} placeholder={t('adminCoverageCountriesPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
              </label>
            </div>
          </fieldset>
          <label className="sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCustomerTerms')}</span>
            <textarea value={agreementForm.customerTerms} onChange={(event) => setAgreementForm({ ...agreementForm, customerTerms: event.target.value })} rows={2} placeholder={t('adminAgreementCustomerTermsPlaceholder')} className="w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
          </label>
          <label className="sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReasonForAgreement')}</span>
            <input required maxLength={1000} value={agreementForm.reason} onChange={(event) => setAgreementForm({ ...agreementForm, reason: event.target.value })} placeholder={t('adminAgreementReasonPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-3">
            <label>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminMaxPerTransaction')}</span>
              <input inputMode="decimal" value={agreementForm.maxTransaction} onChange={(event) => setAgreementForm({ ...agreementForm, maxTransaction: event.target.value })} placeholder={t('adminOptional')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
            </label>
            <label>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminDailyPerCustomer')}</span>
              <input inputMode="decimal" value={agreementForm.dailyLimit} onChange={(event) => setAgreementForm({ ...agreementForm, dailyLimit: event.target.value })} placeholder={t('adminOptional')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
            </label>
            <label>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminLifetimePerCustomer')}</span>
              <input inputMode="decimal" value={agreementForm.lifetimeLimit} onChange={(event) => setAgreementForm({ ...agreementForm, lifetimeLimit: event.target.value })} placeholder={t('adminOptional')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
            </label>
          </div>
          <label className="sm:col-span-2 flex items-start gap-3 rounded-xl border border-line-sky-500/55 bg-sky-500/9 p-3">
            <input type="checkbox" checked={agreementForm.requiresCustomerEntitlement} onChange={(event) => setAgreementForm({ ...agreementForm, requiresCustomerEntitlement: event.target.checked })} className="mt-1 h-4 w-4 accent-sky-500" />
            <span><strong className="block text-sm text-gray-900 dark:text-white">{t('adminRestrictAssignedCustomers')}</strong><span className="mt-1 block text-xs leading-5 text-fg-gray-muted">{t('adminRestrictAssignedCustomersDescription')}</span></span>
          </label>
          <div className="sm:col-span-2 rounded-xl border border-line-amber-500/55 bg-amber-500/9 p-3">
            <strong className="block text-sm text-gray-900 dark:text-white">{t('adminGuestCreditCaps')}</strong>
            <span className="mt-1 block text-xs leading-5 text-fg-gray-muted">{t('adminGuestCreditCapsDescription')}</span>
          </div>
          <button disabled={busy || !selectablePartners.length} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-sky px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85"><Plus className="h-4 w-4" /> {t('adminCreateDraftAgreement')}</button>
        </form>
      </Section>
      </div>
      <OxsteedCreditPartnerLedger partners={selectablePartners} currencyOptions={currencyOptions} busy={busy} onError={setError} onNotice={setNotice} />
      <Section eyebrow="Partner network" title="Restaurants and agreements" detail="A partner must be Active and have an Active agreement before it appears in customer eligibility results." action={<div className="flex flex-wrap items-center gap-2"><span className="sr-only">{t('adminSearchPartners')}</span><span className="w-40" onKeyDown={(event) => { if (event.key === 'Enter' && !event.defaultPrevented) applyPartnerDirectoryFilters(); }}><SuggestDropdown
            id="credit-partner-directory-search"
            items={partnerDirectorySuggestItems}
            value={partnerDirectorySearch}
            onQueryChange={setPartnerDirectorySearch}
            onSelect={(item) => {
              const next = item.title || '';
              setPartnerDirectorySearch(next);
              setPartnerDirectoryQuery({
                search: next.trim(),
                status: partnerDirectoryStatus === 'all' ? '' : partnerDirectoryStatus,
                offset: 0,
              });
            }}
            recentsKey="oxsteed_admin_credit_partner_directory_search_recents"
            placeholder={t('adminSearchPartnersPlaceholder')}
            ariaLabel={t('adminSearchPartnersPlaceholder')}
            className="sd-admin-dark"
          /></span><select aria-label={t('adminPartnerStatusFilter')} value={partnerDirectoryStatus} onChange={(event) => setPartnerDirectoryStatus(event.target.value)} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="all">{t('adminAllStatuses')}</option><option value="pending">{t('statusPending')}</option><option value="active">{t('statusActive')}</option><option value="suspended">{t('statusSuspended')}</option><option value="terminated">{t('statusTerminated')}</option></select><button type="button" onClick={applyPartnerDirectoryFilters} disabled={loading || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{t('adminApply')}</button><button type="button" onClick={clearPartnerDirectoryFilters} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminClear')}</button><button type="button" onClick={downloadPartnerDirectory} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('adminDownloadCsv')}</button></div>}><div role="region" tabIndex={0} aria-label={t('adminPartnerNetwork')} className="admin-experience-table-wrap mt-5 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">{loading && !overview ? <div className="flex items-center justify-center py-14 text-fg-gray-muted"><Loader2 className="h-6 w-6 animate-spin text-fg-orange-muted" /></div> : <table className="admin-experience-table min-w-[980px] w-full text-left text-xs"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminRestaurant')}</th><th className="px-3 py-3 font-medium">{t('adminCurrency')}</th><th className="px-3 py-3 font-medium">{t('adminPartner')}</th><th className="px-3 py-3 font-medium">{t('adminAgreements')}</th><th className="px-3 py-3 font-medium">{t('adminUpdated')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{!partnerDirectory.length ? <tr><td colSpan="6" className="px-3 py-10 text-center text-fg-gray-muted">{partnerDirectoryQuery.search || partnerDirectoryQuery.status ? t('adminNoPartnerFilterMatches') : t('adminNoPartnersEnrolled')}</td></tr> : partnerDirectory.map((partner) => <tr key={partner.partnerId}><td className="px-3 py-3"><strong className="text-gray-900 dark:text-white">{partnerDisplayName(partner, t, 'adminRestaurantFallback')}</strong>{partner.restaurantId ? <p className="mt-1 text-fg-gray">{t('adminRestaurantIdValue', { id: partner.restaurantId })}</p> : null}</td><td className="px-3 py-3 font-semibold text-fg-sky">{partner.settlementCurrencyCode || 'USD'}</td><td className="px-3 py-3"><Badge status={partner.status} /></td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">{t('adminActiveOfTotal', { active: partner.activeAgreementCount, total: partner.agreementCount })}</td><td className="px-3 py-3 text-fg-gray-muted">{dateTime(partner.updatedAt)}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-2">{partner.status === 'pending' && <button disabled={busy} onClick={() => requestPartnerActivation(partner)} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminActivate')}</button>}{partner.status === 'active' && <button disabled={busy} onClick={() => transitionPartner(partner, 'suspended')} className="rounded-lg border border-line-amber-500/65 px-2.5 py-2 font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('adminSuspend')}</button>}{partner.status === 'suspended' && <button disabled={busy} onClick={() => requestPartnerActivation(partner)} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminReactivate')}</button>}{(partner.status === 'active' || partner.status === 'suspended') && <button disabled={busy} onClick={() => transitionPartner(partner, 'terminated')} className="rounded-lg border border-line-red-500/65 px-2.5 py-2 font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('adminTerminate')}</button>}</div></td></tr>)}</tbody></table>}</div>{partnerDirectoryPagination.hasMore && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 dark:border-gray-800 px-3 py-3 text-xs text-fg-gray-muted"><span>{t('adminShowingPartners', { shown: partnerDirectory.length, total: partnerDirectoryPagination.total })}</span><button type="button" onClick={() => load({ quiet: true, appendPartnerDirectory: true, partnerDirectoryOffset: partnerDirectoryPagination.nextOffset || 0 })} disabled={loadingMorePartnerDirectory || loading || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{loadingMorePartnerDirectory ? t('adminLoading') : t('adminLoadMorePartners')}</button></div>}{!partnerDirectoryPagination.hasMore && partnerDirectory.length > 0 && <p className="mt-3 text-xs text-fg-gray">{t('adminShowingAllPartners', { total: partnerDirectoryPagination.total })}</p>}</Section>
      <Section eyebrow="Agreement lifecycle" title="Active and pending terms" detail="Use lifecycle transitions instead of deleting agreements so the historical record remains intact." action={<button type="button" onClick={downloadAgreementHistory} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('adminDownloadCsv')}</button>}><div role="region" tabIndex={0} aria-label={t('adminPartnerNetwork')} className="admin-experience-table-wrap mt-5 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">{!agreements.length ? <div className="py-14 text-center text-sm text-fg-gray-muted">{t('adminNoAgreementsCreated')}</div> : <table className="admin-experience-table min-w-[1000px] w-full text-left text-xs"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminRestaurant')}</th><th className="px-3 py-3 font-medium">{t('adminVersion')}</th><th className="px-3 py-3 font-medium">{t('adminLifecycle')}</th><th className="px-3 py-3 font-medium">{t('adminCoverage')}</th><th className="px-3 py-3 font-medium">{t('adminLimits')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{agreements.map((agreement) => <tr key={agreement.id}><td className="px-3 py-3 text-gray-900 dark:text-white">{partnerDisplayName(agreement, t, 'adminPartnerRestaurant')}<p className="mt-1 text-fg-gray">{dateTime(agreement.startsAt)}{agreement.endsAt ? ` ${t('adminTo')} ${dateTime(agreement.endsAt)}` : ''}</p></td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">{t('adminAgreementVersion', { version: agreement.version })}</td><td className="px-3 py-3"><Badge status={agreement.status} /></td><td className="max-w-[240px] px-3 py-3 text-fg-gray dark:text-gray-400">{agreement.requiresCustomerEntitlement ? <p className="font-semibold text-fg-amber">{t('adminAssignedCustomersOnly')}</p> : <p className="font-semibold text-fg-emerald">{t('adminPartnerWide')}</p>}{localizeCreditOrderTypes(agreement.allowedOrderTypes, t) || t('adminNoOrderTypesSet')}{agreement.allowedSurfaces?.length ? <p className="mt-1 text-fg-sky">{t('adminSurfacesLabel', { surfaces: agreement.allowedSurfaces.join(', ') })}</p> : null}{agreement.allowedCategories?.length ? <p className="mt-1 text-fg-gray">{agreement.allowedCategories.join(', ')}</p> : null}{agreement.allowedMenuItemIds?.length ? <p className="mt-1 text-fg-gray">{t('adminMenuItemsRestricted', { count: agreement.allowedMenuItemIds.length })}</p> : null}{geographyLabel(agreement.geography, t) ? <p className="mt-1 break-words text-fg-sky">{geographyLabel(agreement.geography, t)}</p> : <p className="mt-1 text-fg-gray">{t('adminAllRestaurantLocations')}</p>}</td><td className="px-3 py-3 text-fg-gray dark:text-gray-400"><span className="font-semibold text-fg-sky">{agreement.settlementCurrencyCode || 'USD'}</span><br />{agreement.maxTransactionCents ? money(agreement.maxTransactionCents, agreement.settlementCurrencyCode) : t('adminNoPerTransactionCap')}{agreement.dailyCustomerLimitCents ? <p className="mt-1 text-fg-gray">{t('adminDailyAmount', { amount: money(agreement.dailyCustomerLimitCents, agreement.settlementCurrencyCode) })}</p> : null}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-2">{agreement.status === 'draft' && <button disabled={busy} onClick={() => transitionAgreement(agreement, 'pending_approval')} className="rounded-lg bg-solid-sky px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminSubmitAgreement')}</button>}{agreement.status === 'pending_approval' && <button disabled={busy} onClick={() => transitionAgreement(agreement, 'active')} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminApproveActivate')}</button>}{agreement.status === 'active' && <button disabled={busy} onClick={() => transitionAgreement(agreement, 'suspended')} className="rounded-lg border border-line-amber-500/65 px-2.5 py-2 font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('adminSuspend')}</button>}{agreement.status === 'suspended' && <button disabled={busy} onClick={() => transitionAgreement(agreement, 'active')} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminReactivate')}</button>}</div></td></tr>)}</tbody></table>}</div></Section>
      <OxsteedCreditEntitlements agreements={agreements} customerAccounts={customerAccounts} currencyMetadata={overview?.currencyMetadata} busy={busy} />
      </main>
    </>
  );
}
