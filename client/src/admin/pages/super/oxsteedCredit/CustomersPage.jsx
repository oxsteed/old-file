import { useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../../hooks/useAuth';
import { useHasGrant } from '../../../lib/GrantGuard';
import { isValidTransferRecipientId } from '../../../../lib/transferReviewGuards';
import { creditAdminScopeKey,creditAdminEpoch,creditAdminCurrent,parseExactMinor,formatPolicyMoney } from '../../../lib/creditPolicySurface';
import '../../../../styles/CreditAdminExperience.css';
import '../../../../styles/CreditAdminPolicyPages.css';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import { localizeCreditOrderTypes, localizeCreditStatus } from '../../../../lib/creditStatus';
import { SuggestDropdown } from '../../../../components/SuggestDropdown';
import '../../../lib/suggestDropdownAdmin.css';
import {
  AdminActionDialog,
  Badge,
  CreditSubNav,
  CUSTOMER_ACCOUNT_PAGE_SIZE,
  DEFAULT_CURRENCY_OPTIONS,
  Section,
  dateTime,

  useCreditDialog,
  useCreditPageState,
  requestStepupChallengeCode,
} from './shared';
import OxsteedCreditCustomerDetail from '../OxsteedCreditCustomerDetail';

const money=formatPolicyMoney;
export default function CustomerCreditWorkspace() {
  const [params] = useSearchParams();const {user}=useAuth();
  return <OxsteedCreditCustomersPage user={user} key={`${params.get('customerId') || ''}:${params.get('currencyCode') || ''}:${creditAdminScopeKey(user)}`} />;
}

function OxsteedCreditCustomersPage({user}) {
  const { t } = useTranslation('credit');
  const grant=useHasGrant('manage_financials');
  const canManage=user?.role==='super_admin'||(user?.role==='admin'&&!grant.loading&&grant.allowed);
  const manageRef=useRef(canManage);manageRef.current=canManage;
  const epoch=useRef(creditAdminEpoch()).current,alive=useRef(true),makerLock=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;}},[]);
  const current=()=>alive.current&&creditAdminCurrent(epoch);
  const [contextParams] = useSearchParams();
  const contextCustomerId = /^[0-9a-f-]{36}$/i.test(contextParams.get('customerId') || '') ? contextParams.get('customerId') : '';
  const contextCurrency = /^[A-Z]{3}$/.test(contextParams.get('currencyCode') || '') ? contextParams.get('currencyCode') : '';
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [overview, setOverview] = useState(null);
  const [customerAccounts, setCustomerAccounts] = useState([]);
  const {t: tContact}=useTranslation('common');
  const [exactContactSearch,setExactContactSearch]=useState(false);
  const contactSearchLabel=exactContactSearch?tContact('adminMessages.exactContactSearchPlaceholder'):t('adminWalletSearchPlaceholder');
  const [accountLoading,setAccountLoading]=useState(true);
  const [accountError,setAccountError]=useState('');
  const [overviewError,setOverviewError]=useState('');
  const [loadedScope,setLoadedScope]=useState(null);

  // Typeahead suggestions from the latest loaded customer wallet rows.
  const customerWalletSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const account of customerAccounts) {
      if (account.accountId == null || seen.has(account.accountId)) continue;
      seen.add(account.accountId);
      const title = account.name || account.email || String(account.accountId);
      items.push({ id: account.accountId, customerId:account.customerId, title, meta: account.email || account.customerId || undefined });
    }
    return items;
  }, [customerAccounts]);
  const [customerAccountTotal, setCustomerAccountTotal] = useState(null);
  const [customerAccountOffset, setCustomerAccountOffset] = useState(0);
  const [customerAccountHasMore, setCustomerAccountHasMore] = useState(false);
  const [customerForm, setCustomerForm] = useState({ customerId: '', amount: '', currencyCode: 'USD', fundingReference: '', reason: '' });
  const [accountStatusForm, setAccountStatusForm] = useState({ customerId: '', currencyCode: 'USD', status: 'suspended', reason: '' });
  const [customerAccountSearch, setCustomerAccountSearch] = useState(contextCustomerId);
  const [customerAccountStatus, setCustomerAccountStatus] = useState('all');
  const [customerAccountCurrency, setCustomerAccountCurrency] = useState('all');
  const [customerAccountQuery, setCustomerAccountQuery] = useState({ search: contextCustomerId, status: '', currencyCode: contextCustomerId ? contextCurrency : '', offset: 0 });
  const [customerDetailAccount, setCustomerDetailAccount] = useState(contextCustomerId && contextCurrency ? { customerId: contextCustomerId, currencyCode: contextCurrency } : null);
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const currencyOptions = overview?.supportedCurrencies?.length ? overview.supportedCurrencies : DEFAULT_CURRENCY_OPTIONS;
  const queryScope=JSON.stringify(customerAccountQuery);
  const accountCurrent=loadedScope===queryScope&&!accountLoading&&!accountError;
  const filteredCustomerAccounts=accountCurrent?customerAccounts:[];

  const load=useCallback(async({quiet=false}={})=>{
    const requestId=++loadRequestRef.current;
    if(!quiet)setLoading(true);
    setAccountLoading(true);setAccountError('');setOverviewError('');
    const valid=()=>current()&&requestId===loadRequestRef.current;
    const walletQuery=customerAccountQuery;
    const walletParams={limit:CUSTOMER_ACCOUNT_PAGE_SIZE,offset:Number(walletQuery.offset)||0};
    if(walletQuery.search)walletParams.search=walletQuery.search;
    if(walletQuery.status)walletParams.status=walletQuery.status;
    if(walletQuery.currencyCode)walletParams.currencyCode=walletQuery.currencyCode;
    const overviewRead=(async()=>{
      try{const response=await adminApi.get('/admin/super/oxsteed-credit/overview');if(valid()){if(!response.data||typeof response.data!=='object')throw new Error('overview unavailable');setOverview(response.data);}}
      catch(err){if(valid())setOverviewError(safeCreditErrorMessage(err,t('adminLoadFailed')));}
    })();
    const accountRead=(async()=>{
      try{
        const response=await adminApi.get('/admin/super/oxsteed-credit/accounts',{params:walletParams});
        if(!valid())return;
        if(!Array.isArray(response.data?.accounts))throw new Error('accounts unavailable');
        setCustomerAccounts(response.data.accounts);
        setExactContactSearch(response.data.contact_search?.mode==='exact_email');
        const total=response.data.total==null?null:Number(response.data.total);
        setCustomerAccountTotal(Number.isSafeInteger(total)&&total>=0?total:null);
        setCustomerAccountOffset(walletParams.offset);
        setCustomerAccountHasMore(response.data.hasMore===true||(!('hasMore' in response.data)&&response.data.accounts.length===CUSTOMER_ACCOUNT_PAGE_SIZE));
        setLoadedScope(JSON.stringify(walletQuery));
      }catch(err){if(valid())setAccountError(safeCreditErrorMessage(err,t('adminLoadFailed')));}
      finally{if(valid())setAccountLoading(false);}
    })();
    await Promise.all([overviewRead,accountRead]);if(valid())setLoading(false);
  },[customerAccountQuery,t]);
  useEffect(()=>{load();return()=>{loadRequestRef.current++;};},[load]);
  const beginMaker=()=>{
    if(!canManage||makerLock.current||!current())return false;
    makerLock.current=true;setBusy(true);setNotice('');setError('');return true;
  };
  const endMaker=()=>{makerLock.current=false;setBusy(false);};
  const updateMoneyDraft=(field,value)=>setCustomerForm(f=>field==='customerId'||field==='currencyCode'?(String(f[field])===String(value)?f:{...f,[field]:value,amount:'',fundingReference:'',reason:''}):{...f,[field]:value});
  const updateStatusDraft=(field,value)=>setAccountStatusForm(f=>field==='customerId'||field==='currencyCode'?(String(f[field])===String(value)?f:{...f,[field]:value,reason:'',status:'suspended'}):{...f,[field]:value});
  const loadCustomerCredit = async (event) => {
    event.preventDefault();
    const amountCents = parseExactMinor(customerForm.amount,customerForm.currencyCode);
    if (amountCents === null) { setError(t('adminCreditAmountInvalid')); return; }
    if(!isValidTransferRecipientId(customerForm.customerId.trim())||!beginMaker())return;
    // Auth audit item 11: dedicated maker routes verify a fresh
    // 'pending_action_request' step-up challenge before queueing.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'pending_action_request',
      description: t('creditStepupConfirmDescription'),
      amountCents, currencyCode: customerForm.currencyCode,
    });
    if(!stepup||!current()||!manageRef.current){endMaker();return;}
    const actionPayload={amountCents,currencyCode:customerForm.currencyCode,fundingReference:customerForm.fundingReference,reason:customerForm.reason};
    const payload={...actionPayload,...stepup};
    const keyPayload={customerId:customerForm.customerId.trim(),...actionPayload};
    try {
      const response = await adminApi.post(`/admin/super/oxsteed-credit/customers/${customerForm.customerId}/loads`, payload, { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-load', keyPayload) } });
      if(!current())return;
      idempotencyKeysRef.current.clear('credit-load', keyPayload);
      // Phase 7 (gap 9): 202 means the load queued as a pending action for a
      // second admin instead of posting immediately.
      setNotice(response.status === 202 ? t('adminMakerCheckerQueued') : t('adminCustomerGrantPosted'));
      setCustomerForm({ customerId: '', amount: '', currencyCode: 'USD', fundingReference: '', reason: '' });
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminCustomerGrantFailed')));
    } finally {endMaker();}
  };
  const adjustCustomerCredit = async (event) => {
    event.preventDefault();
    const amountCents=parseExactMinor(customerForm.amount,customerForm.currencyCode);
    if(amountCents===null){setError(t('adminCreditAmountInvalid'));return;}
    if(!isValidTransferRecipientId(customerForm.customerId.trim())||!beginMaker())return;
    const confirmed=await requestDialog({kind:'confirm',title:t('adminConfirmCustomerClawback'),description:t('adminCustomerClawbackDescription',{amount:money(amountCents,customerForm.currencyCode),wallet:customerForm.customerId})});
    if(!confirmed||!current()||!manageRef.current){endMaker();return;}
    // Auth audit item 11: dedicated maker routes verify a fresh
    // 'pending_action_request' step-up challenge before queueing.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'pending_action_request',
      description: t('creditStepupConfirmDescription'),
      amountCents, currencyCode: customerForm.currencyCode,
    });
    if(!stepup||!current()||!manageRef.current){endMaker();return;}
    const actionPayload={amountCents,currencyCode:customerForm.currencyCode,direction:'debit',reason:customerForm.reason};
    const payload={...actionPayload,...stepup};
    const keyPayload={customerId:customerForm.customerId.trim(),...actionPayload};
    try {
      const response = await adminApi.post(`/admin/super/oxsteed-credit/customers/${customerForm.customerId}/adjustments`, payload, { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-adjustment', keyPayload) } });
      if(!current())return;
      idempotencyKeysRef.current.clear('credit-adjustment', keyPayload);
      // Phase 7 (gap 9): 202 means the adjustment queued as a pending action
      // for a second admin instead of posting immediately.
      setNotice(response.status === 202 ? t('adminMakerCheckerQueued') : t('adminCustomerClawbackPosted'));
      setCustomerForm({ customerId: '', amount: '', currencyCode: 'USD', fundingReference: '', reason: '' });
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminCustomerAdjustmentFailed')));
    } finally {endMaker();}
  };
  const updateAccountStatus = async (event) => {
    event.preventDefault();
    if(!isValidTransferRecipientId(accountStatusForm.customerId.trim())||!beginMaker())return;
    // ADM-082: suspending/reactivating/closing a wallet locks or unlocks
    // customer funds; require a fresh step-up challenge.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'credit_account_status_update',
      description: t('creditStepupConfirmDescription'),
    });
    if(!stepup||!current()||!manageRef.current){endMaker();return;}
    const actionPayload={currencyCode:accountStatusForm.currencyCode,status:accountStatusForm.status,reason:accountStatusForm.reason};
    const payload={...actionPayload,...stepup};
    const keyPayload={customerId:accountStatusForm.customerId.trim(),...actionPayload};
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/customers/${accountStatusForm.customerId}/status`, payload, { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-status', keyPayload) } });
      if(!current())return;
      idempotencyKeysRef.current.clear('credit-status', keyPayload);
      setNotice(t('adminCustomerAccountMoved', { status: localizeCreditStatus(accountStatusForm.status, t) }));
      setAccountStatusForm({ customerId: '', currencyCode: 'USD', status: 'suspended', reason: '' });
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminCustomerAccountStatusFailed')));
    } finally {endMaker();}
  };
  const applyCustomerAccountFilters = () => {
    setCustomerAccountQuery({
      search: customerAccountSearch.trim(),
      status: customerAccountStatus === 'all' ? '' : customerAccountStatus,
      currencyCode: customerAccountCurrency === 'all' ? '' : customerAccountCurrency,
      offset: 0,
    });
  };
  const clearCustomerAccountFilters = () => {
    setCustomerAccountSearch('');
    setCustomerAccountStatus('all');
    setCustomerAccountCurrency('all');
    setCustomerAccountQuery({ search: '', status: '', currencyCode: '', offset: 0 });
  };
  const moveCustomerAccountPage = (offset) => {
    setCustomerAccountQuery((current) => ({ ...current, offset }));
  };
  const selectCustomerAccount = (account) => {
    if(!accountCurrent||busy)return;
    setCustomerForm(f=>f.customerId===account.customerId&&f.currencyCode===account.currencyCode?f:{customerId:account.customerId,currencyCode:account.currencyCode,amount:'',fundingReference:'',reason:''});
    setAccountStatusForm(f=>f.customerId===account.customerId&&f.currencyCode===account.currencyCode?f:{customerId:account.customerId,currencyCode:account.currencyCode,status:'suspended',reason:''});
    setNotice(t('adminCustomerWalletSelected', { customer: account.name || account.email || t('adminCustomer'), currency: account.currencyCode }));
  };
  const inspectCustomerAccount = (account) => {
    if(!accountCurrent||busy)return;
    if(canManage)selectCustomerAccount(account);
    setCustomerDetailAccount(account);
  };
  const downloadCustomerAccounts = async () => {
    if(!current()||!accountCurrent||busy)return;
    setBusy(true); setError(''); setNotice('');
    try {
      const params = {};
      if (customerAccountQuery.search) params.search = customerAccountQuery.search;
      if (customerAccountQuery.status) params.status = customerAccountQuery.status;
      if (customerAccountQuery.currencyCode) params.currencyCode = customerAccountQuery.currencyCode;
      const response = await adminApi.get('/admin/super/oxsteed-credit/accounts.csv', { params, responseType: 'blob' });
      if(!current())return;
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-customer-wallets-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminWalletCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminWalletCsvFailed')));
    } finally { setBusy(false); }
  };
  return (
    <>
      <AdminActionDialog dialog={dialog} onResolve={resolveDialog} />
      <main className="credit-admin-experience ca-policy-page mx-auto w-full max-w-[1500px] pb-10">
        <CreditSubNav />
      <header className="rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{t('adminCustomerWallets')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminCustomerWalletSearchDescription')}</p>
          </div>
          <button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {overviewError&&<div className="ca-error" role="alert">{overviewError}</div>}
      {accountError&&<div className="ca-error" role="alert">{accountError}<button className="ca-secondary" type="button" onClick={()=>load()} data-track-private>{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      <Section eyebrow={t('adminCustomerWallets')} title={t('adminFindWalletBeforeAction')} detail={t('adminCustomerWalletSearchDescription')} action={<button type="button" onClick={downloadCustomerAccounts} disabled={!accountCurrent || busy} className="inline-flex items-center gap-2 rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('adminDownloadCsv')}</button>}><div className="mt-5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4"><div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_180px]"><label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminSearchWallets')}</span><span className="block" onKeyDown={(event) => { if (event.key === 'Enter' && !event.defaultPrevented) applyCustomerAccountFilters(); }}><SuggestDropdown
              id="credit-customer-wallets-search"
              items={accountCurrent?customerWalletSuggestItems:[]}
              value={customerAccountSearch}
              onQueryChange={setCustomerAccountSearch}
              onSelect={(item) => {
                const next = exactContactSearch?(item.customerId||item.title||''):(item.title||'');
                setCustomerAccountSearch(next);
                setCustomerAccountQuery({
                  search: next.trim(),
                  status: customerAccountStatus === 'all' ? '' : customerAccountStatus,
                  currencyCode: customerAccountCurrency === 'all' ? '' : customerAccountCurrency,
                  offset: 0,
                });
              }}
              recentsKey={'oxsteed_admin_credit_customer_wallets_search_recents:'+String(user?.id??'anonymous')}
              placeholder={contactSearchLabel}
              ariaLabel={contactSearchLabel}
              className="sd-admin-dark"
            /></span></label><label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminAccountState')}</span><select value={customerAccountStatus} onChange={(event) => setCustomerAccountStatus(event.target.value)} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="all">{t('adminAllStates')}</option><option value="active">{t('adminActive')}</option><option value="suspended">{t('adminSuspended')}</option><option value="closed">{t('adminClosed')}</option></select></label><label><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCurrency')}</span><select value={customerAccountCurrency} onChange={(event) => setCustomerAccountCurrency(event.target.value)} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="all">{t('adminAllCurrencies')}</option>{currencyOptions.map((currency) => <option key={currency}>{currency}</option>)}</select></label></div><div className="mt-3 flex flex-wrap items-center justify-between gap-3"><div className="text-xs text-fg-gray-muted">{accountCurrent?t('adminShowingMatchingWallets',{start:customerAccounts.length?customerAccountOffset+1:0,end:customerAccountOffset+customerAccounts.length,total:customerAccountTotal??'—'}):'—'}</div><div className="flex flex-wrap gap-2"><button type="button" onClick={applyCustomerAccountFilters} disabled={loading || busy} className="rounded-lg bg-solid-sky px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminApplyFilters')}</button><button type="button" onClick={clearCustomerAccountFilters} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminClear')}</button><button type="button" onClick={() => moveCustomerAccountPage(Math.max(0, customerAccountOffset - CUSTOMER_ACCOUNT_PAGE_SIZE))} disabled={loading || busy || customerAccountOffset === 0} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminPrevious')}</button><button type="button" onClick={() => moveCustomerAccountPage(customerAccountOffset + CUSTOMER_ACCOUNT_PAGE_SIZE)} disabled={loading || busy || !customerAccountHasMore} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminNext')}</button></div></div><div className="ca-table-wrap ca-table-mobile mt-3 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800"><table role="table" className="ca-table min-w-[1060px] w-full text-left text-xs"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminCustomer')}</th><th className="px-3 py-3 font-medium">{t('adminCurrency')}</th><th className="px-3 py-3 font-medium">{t('adminBalance')}</th><th className="px-3 py-3 font-medium">{t('adminAvailable')}</th><th className="px-3 py-3 font-medium">{t('adminState')}</th><th className="px-3 py-3 font-medium">{t('adminUpdated')}</th><th className="px-3 py-3 font-medium">{t('adminAction')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{accountError?<tr><td colSpan="7" className="ca-policy-table-empty">{accountError}</td></tr>:!accountCurrent?<tr><td colSpan="7" className="ca-policy-table-empty">{t('adminLoading')}</td></tr>:!filteredCustomerAccounts.length ? <tr><td colSpan="7" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminNoCustomerWalletsMatch')}</td></tr> : filteredCustomerAccounts.map((account) => <tr key={account.accountId}><td data-label={t('adminCustomer')} className="px-3 py-3"><strong className="text-gray-900 dark:text-white">{account.name || t('adminUnnamedCustomer')}</strong><p className="mt-1 text-fg-gray-muted">{account.email || t('adminNoEmail')} </p><p className="mt-1 font-mono text-[10px] text-gray-700">{account.customerId}</p></td><td data-label={t('adminCurrency')} className="px-3 py-3 font-semibold text-fg-sky">{account.currencyCode}</td><td data-label={t('adminBalance')} className="px-3 py-3 text-gray-700 dark:text-gray-300">{money(account.balanceCents, account.currencyCode)}</td><td data-label={t('adminAvailable')} className="px-3 py-3 text-fg-emerald">{money(account.availableBalanceCents, account.currencyCode)}</td><td data-label={t('adminState')} className="px-3 py-3"><Badge status={account.status} />{account.isBanned && <p className="mt-1 text-[10px] text-fg-red">{t('adminPlatformBanned')}</p>}</td><td data-label={t('adminUpdated')} className="px-3 py-3 text-fg-gray-muted">{dateTime(account.updatedAt)}</td><td data-label={t('adminAction')} className="ca-row-actions px-3 py-3"><div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => inspectCustomerAccount(account)} className="rounded-lg bg-solid-sky px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminViewDetails')}</button><button type="button" onClick={() => selectCustomerAccount(account)} disabled={!canManage||busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-2.5 py-2 font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminUseWallet')}</button></div></td></tr>)}</tbody></table></div></div></Section>
      {customerDetailAccount && <OxsteedCreditCustomerDetail account={customerDetailAccount} busy={busy} onClose={() => setCustomerDetailAccount(null)} />}
      {canManage&&<Section eyebrow={t('adminCustomerControls')} title={t('adminGrantAdjustFreezeCredit')} detail={t('adminCustomerControlsDescription')}><div className="mt-5 grid gap-6 xl:grid-cols-3"><form onSubmit={loadCustomerCredit} className="grid gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4"><h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminGrantCredit')}</h3><input disabled={busy} required value={customerForm.customerId} onChange={(event) => updateMoneyDraft('customerId',event.target.value)} placeholder={t('adminCustomerUuidPlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><input disabled={busy} required inputMode="decimal" value={customerForm.amount} onChange={(event) => updateMoneyDraft('amount',event.target.value)} placeholder={t('adminAmountLocalCurrencyPlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><select disabled={busy} value={customerForm.currencyCode} onChange={(event) => updateMoneyDraft('currencyCode',event.target.value)} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">{currencyOptions.map((currency) => <option key={currency}>{currency}</option>)}</select><input disabled={busy} required value={customerForm.fundingReference} onChange={(event) => updateMoneyDraft('fundingReference',event.target.value)} placeholder={t('adminFundingReferencePlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><input disabled={busy} required value={customerForm.reason} onChange={(event) => updateMoneyDraft('reason',event.target.value)} placeholder={t('adminReasonInputPlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><button disabled={busy} className="rounded-xl bg-solid-emerald px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminPostGrant')}</button></form><form onSubmit={adjustCustomerCredit} className="grid gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4"><h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminClawBackCredit')}</h3><input disabled={busy} required value={customerForm.customerId} onChange={(event) => updateMoneyDraft('customerId',event.target.value)} placeholder={t('adminCustomerUuidPlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><input disabled={busy} required inputMode="decimal" value={customerForm.amount} onChange={(event) => updateMoneyDraft('amount',event.target.value)} placeholder={t('adminAmountLocalCurrencyPlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><select disabled={busy} value={customerForm.currencyCode} onChange={(event) => updateMoneyDraft('currencyCode',event.target.value)} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">{currencyOptions.map((currency) => <option key={currency}>{currency}</option>)}</select><input disabled={busy} required value={customerForm.reason} onChange={(event) => updateMoneyDraft('reason',event.target.value)} placeholder={t('adminReasonForClawback')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><span className="text-xs leading-5 text-fg-gray">{t('adminSharedCustomerFields')}</span><button disabled={busy} className="rounded-xl border border-line-amber-500/75 px-4 py-3 text-sm font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('adminPostClawback')}</button></form><form onSubmit={updateAccountStatus} className="grid gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4"><h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminAccountSafetyState')}</h3><input disabled={busy} required value={accountStatusForm.customerId} onChange={(event) => updateStatusDraft('customerId',event.target.value)} placeholder={t('adminCustomerUuidPlaceholder')} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><select disabled={busy} value={accountStatusForm.currencyCode} onChange={(event) => updateStatusDraft('currencyCode',event.target.value)} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">{currencyOptions.map((currency) => <option key={currency}>{currency}</option>)}</select><select disabled={busy} value={accountStatusForm.status} onChange={(event) => updateStatusDraft('status',event.target.value)} className="rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="active">{t('adminActive')}</option><option value="suspended">{t('adminSuspended')}</option><option value="closed">{t('adminClosed')}</option></select><input disabled={busy} required value={accountStatusForm.reason} onChange={(event) => updateStatusDraft('reason',event.target.value)} placeholder={t('adminReasonInputPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><button disabled={busy} className="rounded-xl bg-solid-sky px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminUpdateAccountState')}</button></form></div></Section>}
      </main>
    </>
  );
}
